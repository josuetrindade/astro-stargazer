export interface StoryProps {
  layout?: 'padded' | 'fullscreen' | 'centered';
  class?: string;
}

export interface VariantProps {
  name: string;
  description?: string;
}

export declare const Story: (_props: StoryProps) => any;
export declare const Variant: (_props: VariantProps) => any;
