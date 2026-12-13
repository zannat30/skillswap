'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch (_) {}
  };

  return (
    <div
      style={{
        margin: '10px 0',
        borderRadius: '10px',
        overflow: 'hidden',
        border: '1px solid var(--shadcn-border)',
        background: '#09090b'
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 12px',
          background: '#18181b',
          borderBottom: '1px solid var(--shadcn-border)',
          fontSize: '0.72rem',
          color: 'var(--shadcn-muted-fg)'
        }}
      >
        <span style={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600 }}>
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            background: 'transparent',
            border: 'none',
            color: copied ? '#10b981' : 'var(--shadcn-muted-fg)',
            cursor: 'pointer',
            fontSize: '0.72rem',
            padding: '2px 4px'
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre
        style={{
          margin: 0,
          padding: '12px',
          overflowX: 'auto',
          fontSize: '0.8rem',
          lineHeight: 1.55,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          color: '#e4e4e7'
        }}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={idx}
          style={{
            background: 'rgba(16, 185, 129, 0.12)',
            color: '#6ee7b7',
            padding: '1px 5px',
            borderRadius: '4px',
            fontSize: '0.84em',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
          }}
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={idx} style={{ color: '#fafafa', fontWeight: 700 }}>
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      return (
        <em key={idx} style={{ fontStyle: 'italic', color: '#d4d4d8' }}>
          {token.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

function renderTextBlock(block: string, blockKey: string) {
  const lines = block.split('\n');
  const elements: React.ReactNode[] = [];
  let listItems: { type: 'ul' | 'ol'; items: string[] } | null = null;

  const flushList = (keySuffix: number) => {
    if (!listItems) return;
    const Tag = listItems.type;
    elements.push(
      <Tag
        key={`${blockKey}-list-${keySuffix}`}
        style={{
          margin: '6px 0 10px 20px',
          padding: 0,
          lineHeight: 1.65,
          display: 'flex',
          flexDirection: 'column',
          gap: '4px'
        }}
      >
        {listItems.items.map((item, idx) => (
          <li key={idx}>{renderInline(item)}</li>
        ))}
      </Tag>
    );
    listItems = null;
  };

  lines.forEach((rawLine, lineIdx) => {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      flushList(lineIdx);
      return;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushList(lineIdx);
      const level = headingMatch[1].length;
      const fontSize = level === 1 ? '1.1rem' : level === 2 ? '1.0rem' : '0.94rem';
      elements.push(
        <div
          key={`${blockKey}-h-${lineIdx}`}
          style={{
            fontSize,
            fontWeight: 700,
            color: '#fafafa',
            marginTop: lineIdx === 0 ? '0px' : '12px',
            marginBottom: '6px'
          }}
        >
          {renderInline(headingMatch[2])}
        </div>
      );
      return;
    }

    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (listItems && listItems.type !== 'ul') flushList(lineIdx);
      if (!listItems) listItems = { type: 'ul', items: [] };
      listItems.items.push(ulMatch[1]);
      return;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listItems && listItems.type !== 'ol') flushList(lineIdx);
      if (!listItems) listItems = { type: 'ol', items: [] };
      listItems.items.push(olMatch[1]);
      return;
    }

    flushList(lineIdx);
    elements.push(
      <p key={`${blockKey}-p-${lineIdx}`} style={{ margin: '0 0 8px 0', lineHeight: 1.65 }}>
        {renderInline(trimmed)}
      </p>
    );
  });

  flushList(lines.length);
  return elements;
}

export function MarkdownRenderer({ content }: MarkdownRendererProps) {
  if (!content) return null;

  const segments: Array<{ type: 'text' | 'code'; value: string; language?: string }> = [];
  const codeBlockRegex = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codeBlockRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: content.slice(lastIndex, match.index) });
    }
    segments.push({
      type: 'code',
      language: match[1] || 'code',
      value: match[2].replace(/\n$/, '')
    });
    lastIndex = codeBlockRegex.lastIndex;
  }

  if (lastIndex < content.length) {
    segments.push({ type: 'text', value: content.slice(lastIndex) });
  }

  return (
    <div style={{ fontSize: '0.9rem', color: '#e4e4e7' }}>
      {segments.map((seg, idx) =>
        seg.type === 'code' ? (
          <CodeBlock key={`seg-${idx}`} language={seg.language || 'code'} code={seg.value} />
        ) : (
          <React.Fragment key={`seg-${idx}`}>{renderTextBlock(seg.value, `seg-${idx}`)}</React.Fragment>
        )
      )}
    </div>
  );
}
