import ts from 'typescript';
import { readdirSync, statSync, existsSync, readFileSync } from 'node:fs';
import { join, relative, extname, basename } from 'node:path';
import type {
  StargazerConfig,
  ZeroPropComponent,
  NeedsStoryComponent,
  RequiredPropInfo,
} from '../types.js';

export interface ComponentAstAnalysis {
  name: string;
  filePath: string; // normalized './src/components/...'
  slug: string;
  category: string;
  hasPropsDeclaration: boolean;
  requiredProps: RequiredPropInfo[];
  matchedDefaultProps?: Record<string, unknown>;
  acceptsLocaleProp?: boolean;
  syntheticProps?: boolean;
  isZeroProp: boolean;
  reason?: string;
}

export function hasVisualTemplateMarkup(source: string): boolean {
  let body = source
    .replace(/^\uFEFF?\s*---\s*\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/^\uFEFF?\s*---\s*\r?\n---(?:\r?\n|$)/, '');
  body = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  return body.trim().length > 0;
}

const SAFE_HTML_HERITAGE = new Set([
  'HTMLAttributes',
  'Polymorphic',
]);

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'component';
}

export function categoryFromComponentPath(relFilePath: string, componentsDir = 'src/components'): string {
  const norm = relFilePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const normDir = componentsDir.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  const rel = norm.startsWith(normDir + '/') ? norm.slice(normDir.length + 1) : norm;
  const parts = rel.split('/');
  if (parts.length > 1) {
    return parts.slice(0, -1).join('/');
  }
  return 'Components';
}

export function extractAstroFrontmatter(source: string): string {
  const match = source.match(/^\uFEFF?\s*---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (match) return match[1];
  const emptyMatch = source.match(/^\uFEFF?\s*---\s*\r?\n---(?:\r?\n|$)/);
  if (emptyMatch) return '';
  return '';
}

function getPropertyName(nameNode: ts.PropertyName): string | null {
  if (ts.isIdentifier(nameNode) || ts.isStringLiteral(nameNode) || ts.isNumericLiteral(nameNode)) {
    return nameNode.text;
  }
  return null;
}

function isUndefinedTypeNode(node: ts.TypeNode | undefined): boolean {
  if (!node) return false;
  if (node.kind === ts.SyntaxKind.UndefinedKeyword) return true;
  if (ts.isUnionTypeNode(node)) {
    return node.types.some((member) => isUndefinedTypeNode(member));
  }
  if (ts.isParenthesizedTypeNode(node)) {
    return isUndefinedTypeNode(node.type);
  }
  return false;
}

function isEmptyDefensiveDefault(init: ts.Expression): boolean {
  let node: ts.Expression = init;
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    node = node.expression;
  }
  if (ts.isArrayLiteralExpression(node) && node.elements.length === 0) return true;
  if (ts.isObjectLiteralExpression(node) && node.properties.length === 0) return true;
  if (ts.isStringLiteral(node) && node.text === '') return true;
  if (ts.isNoSubstitutionTemplateLiteral(node) && node.text === '') return true;
  if (node.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isIdentifier(node) && node.text === 'undefined') return true;
  return false;
}

function isEmptyCollectionDefault(init: ts.Expression): boolean {
  let node: ts.Expression = init;
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    node = node.expression;
  }
  if (ts.isArrayLiteralExpression(node) && node.elements.length === 0) return true;
  if (ts.isObjectLiteralExpression(node) && node.properties.length === 0) return true;
  return false;
}

function isOpaquePropsType(typeNode: ts.TypeNode | undefined): boolean {
  if (!typeNode) return false;
  if (typeNode.kind === ts.SyntaxKind.AnyKeyword || typeNode.kind === ts.SyntaxKind.UnknownKeyword) {
    return true;
  }
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    return typeNode.typeName.text === 'Record';
  }
  return false;
}

function collectDefaultedDestructuredProps(sourceFile: ts.SourceFile, sfPrinter: ts.Printer): {
  defaulted: Set<string>;
  meaningfulDefaulted: Set<string>;
  emptyCollectionDefaulted: Set<string>;
  inlineAssertionType?: ts.TypeNode;
  directPropsAccess: string[];
  untypedDestructured: string[];
  rawPropsAliases: string[];
  rawAliasProps: string[];
  usesAstroSlots: boolean;
} {
  const defaulted = new Set<string>();
  const meaningfulDefaulted = new Set<string>();
  const emptyCollectionDefaulted = new Set<string>();
  const directPropsAccess = new Set<string>();
  const untypedDestructured = new Set<string>();
  const rawPropsAliases = new Set<string>();
  const rawAliasProps = new Set<string>();
  let inlineAssertionType: ts.TypeNode | undefined;
  let usesAstroSlots = false;

  function isAstroPropsExpr(expr: ts.Expression): { matched: boolean; typeNode?: ts.TypeNode } {
    if (ts.isAsExpression(expr)) {
      const inner = isAstroPropsExpr(expr.expression);
      return inner.matched ? { matched: true, typeNode: expr.type } : { matched: false };
    }
    if (ts.isPropertyAccessExpression(expr)) {
      if (ts.isIdentifier(expr.expression) && expr.expression.text === 'Astro' && expr.name.text === 'props') {
        return { matched: true };
      }
    }
    return { matched: false };
  }

  function hasNullishOrLogicalFallback(node: ts.Expression): boolean {
    let parent = node.parent;
    let cur: ts.Node = node;
    while (parent && ts.isParenthesizedExpression(parent)) {
      cur = parent;
      parent = parent.parent;
    }
    return (
      ts.isBinaryExpression(parent) &&
      (parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        parent.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
      parent.left === cur
    );
  }

  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectBindingPattern(node.name)) {
      const info = isAstroPropsExpr(node.initializer);
      if (info.matched) {
        const concreteType = info.typeNode && !isOpaquePropsType(info.typeNode) ? info.typeNode : undefined;
        if (concreteType) inlineAssertionType = concreteType;
        for (const el of node.name.elements) {
          if (!ts.isBindingElement(el) || el.dotDotDotToken) continue;
          const propKey = el.propertyName
            ? getPropertyName(el.propertyName)
            : ts.isIdentifier(el.name)
              ? el.name.text
              : null;
          if (!propKey) continue;
          if (el.initializer) {
            defaulted.add(propKey);
            if (!isEmptyDefensiveDefault(el.initializer)) {
              meaningfulDefaulted.add(propKey);
            } else if (isEmptyCollectionDefault(el.initializer)) {
              emptyCollectionDefaulted.add(propKey);
            }
          } else if (!concreteType) {
            untypedDestructured.add(propKey);
          }
        }
      }
    } else if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
      const info = isAstroPropsExpr(node.initializer);
      if (info.matched) {
        const concreteType = info.typeNode && !isOpaquePropsType(info.typeNode) ? info.typeNode : undefined;
        if (concreteType) {
          inlineAssertionType = concreteType;
        } else {
          rawPropsAliases.add(node.name.text);
        }
      }
    }

    // Detect `Astro.props.something` outside destructuring
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'Astro' &&
      node.expression.name.text === 'props'
    ) {
      const propName = node.name.text;
      if (!hasNullishOrLogicalFallback(node)) {
        directPropsAccess.add(propName);
      }
    }

    // Detect `<rawAlias>.<propName>` reads (e.g. `props.lang`)
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      rawPropsAliases.has(node.expression.text)
    ) {
      rawAliasProps.add(node.name.text);
    }

    // Check required slot usage hints? Ignore named/default slots in HTML since empty slot rarely crashes,
    // only track if code calls `Astro.slots.render('x')` without guard if ever needed later.
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'Astro' &&
      node.name.text === 'slots'
    ) {
      usesAstroSlots = true;
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  void sfPrinter;
  return {
    defaulted,
    meaningfulDefaulted,
    emptyCollectionDefaulted,
    inlineAssertionType,
    directPropsAccess: [...directPropsAccess],
    untypedDestructured: [...untypedDestructured],
    rawPropsAliases: [...rawPropsAliases],
    rawAliasProps: [...rawAliasProps],
    usesAstroSlots,
  };
}

function collectRequiredFromTypeNode(
  typeNode: ts.TypeNode,
  defaulted: Set<string>,
  printer: ts.Printer,
  sourceFile: ts.SourceFile,
  typeAliases: Map<string, ts.TypeNode>,
  interfaces: Map<string, ts.InterfaceDeclaration>
): { required: RequiredPropInfo[]; unsupportedReason?: string } {
  if (ts.isTypeLiteralNode(typeNode)) {
    const required: RequiredPropInfo[] = [];
    for (const member of typeNode.members) {
      if (ts.isPropertySignature(member)) {
        const name = getPropertyName(member.name);
        if (!name) continue;
        if (member.questionToken) continue;
        if (defaulted.has(name)) continue;
        if (isUndefinedTypeNode(member.type)) continue;
        const typeStr = member.type
          ? printer.printNode(ts.EmitHint.Unspecified, member.type, sourceFile)
          : 'unknown';
        required.push({ name, type: typeStr });
      }
    }
    return { required };
  }

  if (ts.isIntersectionTypeNode(typeNode)) {
    const required: RequiredPropInfo[] = [];
    for (const part of typeNode.types) {
      const sub = collectRequiredFromTypeNode(part, defaulted, printer, sourceFile, typeAliases, interfaces);
      if (sub.unsupportedReason) return { required, unsupportedReason: sub.unsupportedReason };
      required.push(...sub.required);
    }
    return { required };
  }

  if (ts.isTypeReferenceNode(typeNode)) {
    const refName = ts.isIdentifier(typeNode.typeName) ? typeNode.typeName.text : '';
    if (SAFE_HTML_HERITAGE.has(refName)) return { required: [] };
    if (refName && typeAliases.has(refName)) {
      return collectRequiredFromTypeNode(
        typeAliases.get(refName)!,
        defaulted,
        printer,
        sourceFile,
        typeAliases,
        interfaces
      );
    }
    if (refName && interfaces.has(refName)) {
      return collectRequiredFromInterface(
        interfaces.get(refName)!,
        defaulted,
        printer,
        sourceFile,
        typeAliases,
        interfaces
      );
    }
    return { required: [], unsupportedReason: `References external type \`${refName || 'unknown'}\`` };
  }

  if (ts.isParenthesizedTypeNode(typeNode)) {
    return collectRequiredFromTypeNode(
      typeNode.type,
      defaulted,
      printer,
      sourceFile,
      typeAliases,
      interfaces
    );
  }

  if (ts.isUnionTypeNode(typeNode)) {
    const branchResults = typeNode.types.map((member) =>
      collectRequiredFromTypeNode(member, defaulted, printer, sourceFile, typeAliases, interfaces)
    );
    if (branchResults.some((b) => b.required.length === 0 && !b.unsupportedReason)) {
      return { required: [] };
    }
    const concreteBranches = branchResults
      .filter((b) => b.required.length > 0)
      .sort((a, b) => a.required.length - b.required.length);
    if (concreteBranches.length > 0) {
      const seenNames = new Set<string>();
      const deduped: RequiredPropInfo[] = [];
      for (const prop of concreteBranches[0].required) {
        if (!seenNames.has(prop.name)) {
          seenNames.add(prop.name);
          deduped.push(prop);
        }
      }
      return { required: deduped };
    }
    const firstUnsupported = branchResults.find((b) => b.unsupportedReason)?.unsupportedReason;
    return { required: [], unsupportedReason: firstUnsupported };
  }

  return { required: [] };
}

function collectRequiredFromInterface(
  iface: ts.InterfaceDeclaration,
  defaulted: Set<string>,
  printer: ts.Printer,
  sourceFile: ts.SourceFile,
  typeAliases: Map<string, ts.TypeNode>,
  interfaces: Map<string, ts.InterfaceDeclaration>
): { required: RequiredPropInfo[]; unsupportedReason?: string } {
  const required: RequiredPropInfo[] = [];

  if (iface.heritageClauses) {
    for (const clause of iface.heritageClauses) {
      for (const exprType of clause.types) {
        const baseName = ts.isIdentifier(exprType.expression) ? exprType.expression.text : '';
        if (SAFE_HTML_HERITAGE.has(baseName)) continue;
        if (baseName && interfaces.has(baseName)) {
          const sub = collectRequiredFromInterface(
            interfaces.get(baseName)!,
            defaulted,
            printer,
            sourceFile,
            typeAliases,
            interfaces
          );
          if (sub.unsupportedReason) return sub;
          required.push(...sub.required);
        } else if (baseName && typeAliases.has(baseName)) {
          const sub = collectRequiredFromTypeNode(
            typeAliases.get(baseName)!,
            defaulted,
            printer,
            sourceFile,
            typeAliases,
            interfaces
          );
          if (sub.unsupportedReason) return sub;
          required.push(...sub.required);
        } else {
          return {
            required,
            unsupportedReason: `Props extends external type \`${baseName || exprType.getText(sourceFile)}\``,
          };
        }
      }
    }
  }

  for (const member of iface.members) {
    if (ts.isPropertySignature(member)) {
      const name = getPropertyName(member.name);
      if (!name) continue;
      if (member.questionToken) continue;
      if (defaulted.has(name)) continue;
      if (isUndefinedTypeNode(member.type)) continue;
      const typeStr = member.type
        ? printer.printNode(ts.EmitHint.Unspecified, member.type, sourceFile)
        : 'unknown';
      required.push({ name, type: typeStr });
    }
  }

  return { required };
}

function hasPropInTypeNode(
  typeNode: ts.TypeNode,
  propName: string,
  typeAliases: Map<string, ts.TypeNode>,
  interfaces: Map<string, ts.InterfaceDeclaration>
): boolean {
  if (ts.isTypeLiteralNode(typeNode)) {
    return typeNode.members.some((m) => ts.isPropertySignature(m) && getPropertyName(m.name) === propName);
  }
  if (ts.isIntersectionTypeNode(typeNode) || ts.isUnionTypeNode(typeNode)) {
    return typeNode.types.some((t) => hasPropInTypeNode(t, propName, typeAliases, interfaces));
  }
  if (ts.isParenthesizedTypeNode(typeNode)) {
    return hasPropInTypeNode(typeNode.type, propName, typeAliases, interfaces);
  }
  if (ts.isTypeReferenceNode(typeNode)) {
    const refName = ts.isIdentifier(typeNode.typeName) ? typeNode.typeName.text : '';
    if (refName && typeAliases.has(refName)) {
      return hasPropInTypeNode(typeAliases.get(refName)!, propName, typeAliases, interfaces);
    }
    if (refName && interfaces.has(refName)) {
      return hasPropInInterface(interfaces.get(refName)!, propName, typeAliases, interfaces);
    }
  }
  return false;
}

function hasPropInInterface(
  iface: ts.InterfaceDeclaration,
  propName: string,
  typeAliases: Map<string, ts.TypeNode>,
  interfaces: Map<string, ts.InterfaceDeclaration>
): boolean {
  if (iface.members.some((m) => ts.isPropertySignature(m) && getPropertyName(m.name) === propName)) {
    return true;
  }
  if (iface.heritageClauses) {
    for (const clause of iface.heritageClauses) {
      for (const exprType of clause.types) {
        const baseName = ts.isIdentifier(exprType.expression) ? exprType.expression.text : '';
        if (baseName && interfaces.has(baseName)) {
          if (hasPropInInterface(interfaces.get(baseName)!, propName, typeAliases, interfaces)) return true;
        } else if (baseName && typeAliases.has(baseName)) {
          if (hasPropInTypeNode(typeAliases.get(baseName)!, propName, typeAliases, interfaces)) return true;
        }
      }
    }
  }
  return false;
}

const UNSAFE_PRIMITIVE_PROP_RE =
  /^(src|href|url|uri|slug|path|file|image|img|photo|poster|video|audio|icon|id)$/i;
const UNSAFE_PRIMITIVE_SUFFIX_RE = /(Src|Url|Href|Path|Slug|Image|Video)$/;

function synthesizeSafePrimitiveProp(
  prop: RequiredPropInfo
): { ok: true; value: unknown } | { ok: false } {
  if (UNSAFE_PRIMITIVE_PROP_RE.test(prop.name) || UNSAFE_PRIMITIVE_SUFFIX_RE.test(prop.name)) {
    return { ok: false };
  }
  const t = prop.type.trim();
  if (t === 'string') return { ok: true, value: `Sample ${prop.name}` };
  if (t === 'number') return { ok: true, value: 42 };
  if (t === 'boolean') return { ok: true, value: true };
  const unionParts = t
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    unionParts.length > 0 &&
    unionParts.every((p) => /^'[^']*'$/.test(p) || /^"[^"]*"$/.test(p))
  ) {
    return { ok: true, value: unionParts[0].slice(1, -1) };
  }
  return { ok: false };
}

function stripFrontmatterAndComments(source: string): string {
  return source
    .replace(/^\uFEFF?\s*---\s*\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/^\uFEFF?\s*---\s*\r?\n---(?:\r?\n|$)/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
}

export function analyzeAstroComponent(
  source: string,
  absFilePath: string,
  projectRoot: string,
  componentsDir = 'src/components',
  defaultProps?: Record<string, unknown>,
  localeProp = 'lang',
  previewPrimitives = false
): ComponentAstAnalysis {
  const relPath = relative(projectRoot, absFilePath).replace(/\\/g, '/');
  const normFilePath = relPath.startsWith('.') ? relPath : `./${relPath}`;
  const name = basename(absFilePath, '.astro');
  const category = categoryFromComponentPath(normFilePath, componentsDir);
  const frontmatter = extractAstroFrontmatter(source);

  const sourceFile = ts.createSourceFile('frontmatter.ts', frontmatter, ts.ScriptTarget.Latest, true);
  const printer = ts.createPrinter({ removeComments: true });

  const interfaces = new Map<string, ts.InterfaceDeclaration>();
  const typeAliases = new Map<string, ts.TypeNode>();

  for (const stmt of sourceFile.statements) {
    if (ts.isInterfaceDeclaration(stmt)) {
      interfaces.set(stmt.name.text, stmt);
    } else if (ts.isTypeAliasDeclaration(stmt)) {
      typeAliases.set(stmt.name.text, stmt.type);
    }
  }

  const {
    defaulted,
    meaningfulDefaulted,
    emptyCollectionDefaulted,
    inlineAssertionType,
    directPropsAccess,
    untypedDestructured,
    rawPropsAliases,
    rawAliasProps,
  } = collectDefaultedDestructuredProps(sourceFile, printer);

  let hasPropsDeclaration = false;
  let requiredProps: RequiredPropInfo[] = [];
  let reason: string | undefined;
  let acceptsLocaleProp =
    defaulted.has(localeProp) ||
    untypedDestructured.includes(localeProp) ||
    directPropsAccess.includes(localeProp) ||
    rawAliasProps.includes(localeProp);

  if (interfaces.has('Props')) {
    hasPropsDeclaration = true;
    acceptsLocaleProp =
      acceptsLocaleProp || hasPropInInterface(interfaces.get('Props')!, localeProp, typeAliases, interfaces);
    const res = collectRequiredFromInterface(
      interfaces.get('Props')!,
      meaningfulDefaulted,
      printer,
      sourceFile,
      typeAliases,
      interfaces
    );
    requiredProps = res.required;
    reason = res.unsupportedReason;
  } else if (typeAliases.has('Props')) {
    hasPropsDeclaration = true;
    acceptsLocaleProp =
      acceptsLocaleProp || hasPropInTypeNode(typeAliases.get('Props')!, localeProp, typeAliases, interfaces);
    const res = collectRequiredFromTypeNode(
      typeAliases.get('Props')!,
      meaningfulDefaulted,
      printer,
      sourceFile,
      typeAliases,
      interfaces
    );
    requiredProps = res.required;
    reason = res.unsupportedReason;
  } else if (inlineAssertionType) {
    hasPropsDeclaration = true;
    acceptsLocaleProp =
      acceptsLocaleProp || hasPropInTypeNode(inlineAssertionType, localeProp, typeAliases, interfaces);
    const res = collectRequiredFromTypeNode(
      inlineAssertionType,
      meaningfulDefaulted,
      printer,
      sourceFile,
      typeAliases,
      interfaces
    );
    requiredProps = res.required;
    reason = res.unsupportedReason;
  } else {
    const combined = [...directPropsAccess, ...untypedDestructured, ...emptyCollectionDefaulted];
    requiredProps = combined
      .filter((p) => emptyCollectionDefaulted.has(p) || !defaulted.has(p))
      .map((p) => ({ name: p, type: 'unknown' }));
    if (requiredProps.length > 0) {
      reason = 'Untyped `Astro.props` access without defaults';
    } else if (rawPropsAliases.length > 0) {
      const templateBody = stripFrontmatterAndComments(source);
      const spreadsRawProps = rawPropsAliases.some((alias) => {
        const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\{\\s*\\.\\.\\.${escaped}\\s*\\}`).test(templateBody);
      });
      if (spreadsRawProps) {
        reason = 'Forwards untyped `Astro.props` via spread';
      }
    }
  }

  // Deduplicate requiredProps by name preserving order
  const seen = new Set<string>();
  requiredProps = requiredProps.filter((p) => {
    if (seen.has(p.name)) return false;
    seen.add(p.name);
    return true;
  });

  let matchedDefaultProps: Record<string, unknown> | undefined;
  let syntheticProps = false;
  if (defaultProps && Object.keys(defaultProps).length > 0 && requiredProps.length > 0) {
    const satisfied: RequiredPropInfo[] = [];
    const unsatisfied: RequiredPropInfo[] = [];
    for (const prop of requiredProps) {
      if (Object.prototype.hasOwnProperty.call(defaultProps, prop.name)) {
        satisfied.push(prop);
      } else {
        unsatisfied.push(prop);
      }
    }
    if (satisfied.length > 0 && unsatisfied.length === 0 && !reason) {
      matchedDefaultProps = {};
      for (const prop of satisfied) {
        matchedDefaultProps[prop.name] = defaultProps[prop.name];
      }
    } else if (
      satisfied.length > 0 &&
      unsatisfied.length === 0 &&
      reason === 'Untyped `Astro.props` access without defaults'
    ) {
      reason = undefined;
      matchedDefaultProps = {};
      for (const prop of satisfied) {
        matchedDefaultProps[prop.name] = defaultProps[prop.name];
      }
    }
    requiredProps = unsatisfied;
  }

  if (previewPrimitives && !reason && requiredProps.length > 0) {
    const synthesizedEntries: Array<[string, unknown]> = [];
    let allSafe = true;
    for (const prop of requiredProps) {
      const res = synthesizeSafePrimitiveProp(prop);
      if (!res.ok) {
        allSafe = false;
        break;
      }
      synthesizedEntries.push([prop.name, res.value]);
    }
    if (allSafe && synthesizedEntries.length > 0) {
      matchedDefaultProps = { ...(matchedDefaultProps || {}), ...Object.fromEntries(synthesizedEntries) };
      requiredProps = [];
      syntheticProps = true;
    }
  }

  const isZeroProp = requiredProps.length === 0 && !reason;

  return {
    name,
    filePath: normFilePath,
    slug: slugify(name),
    category,
    hasPropsDeclaration,
    requiredProps,
    ...(matchedDefaultProps ? { matchedDefaultProps } : {}),
    ...(acceptsLocaleProp ? { acceptsLocaleProp: true } : {}),
    ...(syntheticProps ? { syntheticProps: true } : {}),
    isZeroProp,
    reason,
  };
}

function walkComponentFiles(dir: string, root: string, excludedPrefixes: string[], out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.') || entry === 'node_modules' || entry === 'dist' || entry === 'dist-stargazer') continue;
    const full = join(dir, entry);
    const rel = relative(root, full).replace(/\\/g, '/');
    if (excludedPrefixes.some((ex) => rel === ex || rel.startsWith(ex.endsWith('/') ? ex : ex + '/'))) {
      continue;
    }
    try {
      const st = statSync(full);
      if (st.isDirectory()) {
        walkComponentFiles(full, root, excludedPrefixes, out);
      } else if (
        extname(entry) === '.astro' &&
        !entry.endsWith('.story.astro') &&
        !entry.endsWith('.stargazer.astro')
      ) {
        out.push(full);
      }
    } catch { }
  }
  return out;
}

export function analyzeProjectComponents(
  projectRoot: string,
  config: StargazerConfig,
  coveredFilePaths: Set<string> = new Set(),
  localeProp = 'lang'
): { zeroProps: ZeroPropComponent[]; needsStory: NeedsStoryComponent[] } {
  const componentsDir = (config.componentsDir || 'src/components').replace(/\\/g, '/').replace(/^\.\//, '');
  const absDir = join(projectRoot, componentsDir);
  const defaultExcludes = [
    'src/layouts',
    'src/pages',
    'src/styles',
    'src/css',
    'src/assets',
    'src/content',
    'src/components/seo',
    'src/components/analytics',
    'stargazer',
  ];
  const userExcludes = (config.exclude || []).map((e) => e.replace(/\\/g, '/').replace(/^\.\//, ''));
  const files = walkComponentFiles(absDir, projectRoot, [...defaultExcludes, ...userExcludes]);

  const analyses: ComponentAstAnalysis[] = [];
  for (const file of files) {
    const src = readFileSync(file, 'utf-8');
    if (!hasVisualTemplateMarkup(src)) continue;
    analyses.push(
      analyzeAstroComponent(
        src,
        file,
        projectRoot,
        componentsDir,
        config.defaultProps,
        localeProp,
        config.previewPrimitives === true
      )
    );
  }

  // Prefer readable category-prefixed slugs whenever base component names collide
  const baseSlugCounts = new Map<string, number>();
  for (const item of analyses) {
    baseSlugCounts.set(item.slug, (baseSlugCounts.get(item.slug) || 0) + 1);
  }
  for (const item of analyses) {
    if ((baseSlugCounts.get(item.slug) || 0) > 1) {
      item.slug = slugify(`${item.category}-${item.name}`);
    }
  }

  // Deterministic unique slugs fallback
  const slugCounts = new Map<string, number>();
  for (const item of analyses) {
    const base = item.slug;
    const n = slugCounts.get(base) || 0;
    if (n > 0) item.slug = `${base}-${n + 1}`;
    slugCounts.set(base, n + 1);
  }

  const zeroProps: ZeroPropComponent[] = [];
  const needsStory: NeedsStoryComponent[] = [];

  for (const item of analyses) {
    const norm = item.filePath.replace(/^\.\//, '').replace(/\\/g, '/');
    const isCovered = coveredFilePaths.has(norm);
    if (isCovered) continue;
    if (item.isZeroProp) {
      if (config.autoZeroProp !== false) {
        zeroProps.push({
          kind: 'auto',
          slug: item.slug,
          name: item.name,
          category: item.category,
          filePath: item.filePath,
          ...(item.matchedDefaultProps ? { defaultProps: item.matchedDefaultProps } : {}),
          ...(item.acceptsLocaleProp ? { acceptsLocaleProp: true } : {}),
          ...(item.syntheticProps ? { syntheticProps: true } : {}),
        });
      }
    } else {
      needsStory.push({
        kind: 'needs-story',
        slug: item.slug,
        name: item.name,
        category: item.category,
        filePath: item.filePath,
        requiredProps: item.requiredProps,
        reason: item.reason,
      });
    }
  }

  zeroProps.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  needsStory.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  return { zeroProps, needsStory };
}
