import React from "react";

interface MarkdownAnswerProps {
  content: string;
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function renderInline(text: string): React.ReactNode[] {
  const tokenRegex = /(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = text.split(tokenRegex);

  return parts.map((part, idx) => {
    if (!part) return null;

    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-950 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[0.84em] text-slate-800 dark:bg-slate-800 dark:text-slate-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (isSafeHttpUrl(href)) {
        return (
          <a
            key={idx}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center font-medium text-orange-600 underline decoration-orange-500/35 underline-offset-2 transition-colors hover:text-orange-500 dark:text-orange-400 dark:decoration-orange-400/40 dark:hover:text-orange-300"
          >
            {label}
          </a>
        );
      }
      return <span key={idx}>{label}</span>;
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

/**
 * Renders structured markdown output cleanly with safe URL handling.
 */
export function MarkdownAnswer({ content }: MarkdownAnswerProps) {
  const lines = content.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul
        key={`${keyPrefix}-list`}
        className="my-3 space-y-2.5 pl-5 list-disc marker:text-orange-500"
      >
        {listItems.map((item, i) => (
          <li key={i} className="text-[15px] leading-relaxed text-slate-700 dark:text-slate-300">
            {renderInline(item)}
          </li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`empty-${idx}`);
      return;
    }

    if (/^[-*_]{3,}$/.test(line)) {
      flushList(`hr-${idx}`);
      blocks.push(
        <hr key={`hr-${idx}`} className="my-5 border-slate-200/80 dark:border-slate-800" />
      );
      return;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushList(`h-${idx}`);
      blocks.push(
        <h3
          key={`h-${idx}`}
          className="mt-6 mb-2.5 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-slate-900 first:mt-0 dark:text-slate-100"
        >
          <span className="h-3.5 w-1 rounded-full bg-gradient-to-b from-orange-500 to-amber-500" />
          <span>{renderInline(headingMatch[2])}</span>
        </h3>
      );
      return;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.+)$/) || line.match(/^\d+\.\s+(.+)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      return;
    }

    flushList(`p-${idx}`);
    blocks.push(
      <p key={`p-${idx}`} className="my-2.5 text-[15px] leading-7 text-slate-700 dark:text-slate-300">
        {renderInline(line)}
      </p>
    );
  });

  flushList("end");
  return <div>{blocks}</div>;
}
