// The part of the UI kit's @rightplace/markdown-editor this page uses. Type checking the package's
// own sources would mix its TipTap types with this repository's copy, so the page declares only this.
declare module "@rightplace/markdown-editor" {
  import type { ForwardRefExoticComponent, RefAttributes } from "react";

  export interface LiveMarkdownEditorRef {
    focus(): void;
    getMarkdown(): string;
    setContent(markdown: string): void;
    getCursor(): number;
    setCursor(offset: number): void;
    replaceSelection(text: string): void;
    insertImageAt(at: { from: number; to: number }, url: string, alt?: string): void;
  }

  export interface LiveMarkdownEditorProps {
    onChange?: (markdown: string) => void;
    onImageDrop?: (file: File) => Promise<string>;
    onImagePaste?: (file: File) => Promise<string>;
    resolveImageSrc?: (src: string) => string;
    unresolveImageSrc?: (src: string) => string;
    stateId?: string;
    readOnly?: boolean;
    className?: string;
  }

  /** Present only in a Core UI whose kit carries the Live editor (check LIVE_MARKDOWN_EDITOR). */
  export const LiveMarkdownEditor: ForwardRefExoticComponent<LiveMarkdownEditorProps & RefAttributes<LiveMarkdownEditorRef>>;
  export const LIVE_MARKDOWN_EDITOR: number | undefined;
  export function htmlToMarkdown(html: string): string;
}
