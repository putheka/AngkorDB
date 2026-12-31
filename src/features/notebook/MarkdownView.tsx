import type { ReactNode } from "react";

import { parseMarkdown, type Block, type Inline } from "@/features/notebook/markdown";

function InlineNodes({ nodes }: { nodes: Inline[] }): ReactNode {
  return nodes.map((node, i) => {
    switch (node.t) {
      case "text":
        return node.text;
      case "code":
        return (
          <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
            {node.text}
          </code>
        );
      case "strong":
        return (
          <strong key={i}>
            <InlineNodes nodes={node.children} />
          </strong>
        );
      case "em":
        return (
          <em key={i}>
            <InlineNodes nodes={node.children} />
          </em>
        );
      case "link":
        // Shown with its address, never clickable: a notebook can come from anyone.
        return (
          <span key={i} className="underline decoration-dotted" title={node.url}>
            <InlineNodes nodes={node.children} />
          </span>
        );
    }
  });
}

const HEADINGS = {
  1: "text-2xl leading-tight font-semibold tracking-tight",
  2: "text-xl leading-snug font-semibold",
  3: "text-base font-semibold",
  4: "font-semibold",
  5: "font-medium",
  6: "font-medium text-muted-foreground",
} as const;

function BlockNode({ block }: { block: Block }) {
  switch (block.t) {
    case "heading":
      return (
        <p role="heading" aria-level={block.level} className={HEADINGS[block.level]}>
          <InlineNodes nodes={block.inline} />
        </p>
      );
    case "paragraph":
      return (
        <p>
          <InlineNodes nodes={block.inline} />
        </p>
      );
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag className={block.ordered ? "list-decimal pl-6" : "list-disc pl-6"}>
          {block.items.map((item, i) => (
            <li key={i}>
              <InlineNodes nodes={item} />
            </li>
          ))}
        </Tag>
      );
    }
    case "quote":
      return (
        <blockquote className="border-l-2 pl-3 text-muted-foreground">
          <InlineNodes nodes={block.inline} />
        </blockquote>
      );
    case "code":
      return (
        <pre className="overflow-x-auto rounded-md bg-muted p-2 font-mono text-[0.85em]">
          {block.text}
        </pre>
      );
    case "rule":
      return <hr className="border-border" />;
  }
}

/** A text cell, drawn from its Markdown. Only elements React makes: nothing in the text is HTML. */
export function MarkdownView({ source }: { source: string }) {
  const blocks = parseMarkdown(source);
  return (
    <div className="flex flex-col gap-2.5 leading-relaxed">
      {blocks.map((block, i) => (
        <BlockNode key={i} block={block} />
      ))}
    </div>
  );
}
