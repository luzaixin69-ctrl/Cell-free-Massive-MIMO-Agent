import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Check, Copy} from 'lucide-react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import {parseMarkdown, type InlineNode, type MarkdownBlock} from './markdown';

const MathFormula = React.memo(function MathFormula({
  content,
  display,
  closed = true,
}: {
  content: string;
  display: boolean;
  closed?: boolean;
}) {
  const html = useMemo(() => {
    if (!content || (display && !closed)) return '';
    return katex.renderToString(content, {
      displayMode: display,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
    });
  }, [content, display, closed]);

  if (!content) return null;

  if (display && !closed) {
    return (
      <div className="md-math-block is-streaming">
        <pre className="md-math-streaming">{content}</pre>
      </div>
    );
  }

  if (display) {
    return (
      <div
        className="md-math-block"
        dangerouslySetInnerHTML={{__html: html}}
      />
    );
  }

  return (
    <span
      className="md-math-inline"
      dangerouslySetInnerHTML={{__html: html}}
    />
  );
});

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea fallback
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-9999px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function CodeBlock({lang, content, closed}: {lang: string; content: string; closed: boolean}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(content);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const displayLang = lang || 'text';

  return (
    <div className={`md-code-block${closed ? '' : ' is-streaming'}`}>
      <div className="md-code-head">
        <span className="md-code-lang">
          {displayLang}
          {!closed && <em className="md-code-streaming">输出中…</em>}
        </span>
        <button
          type="button"
          className={`md-code-copy${copied ? ' copied' : ''}`}
          onClick={() => void handleCopy()}
          aria-label={`复制 ${displayLang} 代码块`}
          title="复制代码"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="md-code-pre">
        <code>{content}</code>
      </pre>
    </div>
  );
}

function renderInlines(nodes: InlineNode[], keyPrefix: string): React.ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
        return <React.Fragment key={key}>{node.value}</React.Fragment>;
      case 'break':
        return <br key={key} />;
      case 'code':
        return (
          <code className="md-inline-code" key={key}>
            {node.value}
          </code>
        );
      case 'math':
        return <MathFormula key={key} content={node.content} display={node.display} />;
      case 'strong':
        return <strong key={key}>{renderInlines(node.children, key)}</strong>;
      case 'em':
        return <em key={key}>{renderInlines(node.children, key)}</em>;
      case 'strike':
        return <del key={key}>{renderInlines(node.children, key)}</del>;
      case 'link':
        return (
          <a key={key} href={node.href} target="_blank" rel="noopener noreferrer">
            {node.text}
          </a>
        );
    }
  });
}

function renderBlocks(blocks: MarkdownBlock[], keyPrefix: string): React.ReactNode[] {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (block.type) {
      case 'heading': {
        const Tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
        return (
          <Tag className={`md-h md-h${block.level}`} key={key}>
            {renderInlines(block.inlines, key)}
          </Tag>
        );
      }
      case 'paragraph':
        return (
          <p className="md-p" key={key}>
            {renderInlines(block.inlines, key)}
          </p>
        );
      case 'code':
        return (
          <CodeBlock key={key} lang={block.lang} content={block.content} closed={block.closed} />
        );
      case 'math':
        return <MathFormula key={key} content={block.content} display closed={block.closed} />;
      case 'hr':
        return <hr className="md-hr" key={key} />;
      case 'blockquote':
        return (
          <blockquote className="md-quote" key={key}>
            {renderBlocks(block.blocks, key)}
          </blockquote>
        );
      case 'list': {
        const ListTag = block.ordered ? 'ol' : 'ul';
        return (
          <ListTag
            className={`md-list ${block.ordered ? 'md-ol' : 'md-ul'}`}
            start={block.ordered && block.start !== 1 ? block.start : undefined}
            key={key}
          >
            {block.items.map((item, itemIdx) => {
              const itemKey = `${key}-i${itemIdx}`;
              return (
                <li key={itemKey}>
                  {renderInlines(item.inlines, itemKey)}
                  {item.children.length > 0 && renderBlocks(item.children, `${itemKey}-c`)}
                </li>
              );
            })}
          </ListTag>
        );
      }
      case 'table':
        return (
          <div className="md-table-wrap" key={key}>
            <table className="md-table">
              <thead>
                <tr>
                  {block.headers.map((cell, cIdx) => (
                    <th
                      key={`${key}-h${cIdx}`}
                      style={
                        block.alignments[cIdx] ? {textAlign: block.alignments[cIdx]!} : undefined
                      }
                    >
                      {renderInlines(cell, `${key}-h${cIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={`${key}-r${rIdx}`}>
                    {row.map((cell, cIdx) => (
                      <td
                        key={`${key}-r${rIdx}-c${cIdx}`}
                        style={
                          block.alignments[cIdx] ? {textAlign: block.alignments[cIdx]!} : undefined
                        }
                      >
                        {renderInlines(cell, `${key}-r${rIdx}-c${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

const MarkdownMessage = React.memo(function MarkdownMessage({text}: {text: string}) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div className="md-content">{renderBlocks(blocks, 'b')}</div>;
});

export default MarkdownMessage;
