import {Fragment, memo, useMemo} from 'react';
import katex from 'katex';
import {delimitedMath, mathFragments} from './symbol-math';

function Formula({latex, display}: {latex: string; display: boolean}) {
  const html = useMemo(() => {
    try {
      if (latex.length > 2048) return '';
      return katex.renderToString(latex, {
        displayMode: display, throwOnError: true, trust: false, strict: 'error',
        maxExpand: 300, maxSize: 12, macros: {'\\bm': '\\boldsymbol', '\\muW': '\\mu\\mathrm{W}'},
      });
    } catch {
      return '';
    }
  }, [latex, display]);
  if (!html) return <code className="sym-fallback" title="公式无法解析，已安全显示原文">{latex}</code>;
  return <span className={display ? 'sym-display' : 'sym-inline'} dangerouslySetInnerHTML={{__html: html}} />;
}

export const SymbolMath = memo(function SymbolMath({text, kind = 'mixed'}: {
  text: string;
  kind?: 'mixed' | 'symbol' | 'dimension';
}) {
  const value = text.trim();
  const explicit = delimitedMath(value);
  if (!explicit.length && (kind === 'symbol' || (kind === 'dimension' &&
    !/[\u3400-\u9fff]|[A-Za-z]{3,}/.test(value.replace(/\\[A-Za-z]+(?:\{[^{}]*\})?/g, ''))))) {
    return <Formula latex={value} display={false} />;
  }
  const nodes = [];
  let cursor = 0;
  for (const part of mathFragments(text)) {
    nodes.push(text.slice(cursor, part.start).replace(/\\\$/g, '$'));
    nodes.push(<Formula key={part.start} latex={part.latex} display={part.display} />);
    cursor = part.end;
  }
  nodes.push(text.slice(cursor).replace(/\\\$/g, '$'));
  return <>{nodes}</>;
});

// Notation-table excerpts may contain bare dimensions in a separate TeX column.
export function SymbolContext({text}: {text: string}) {
  const cells = text.replace(/\\\\(?:\[[^\]]*\])?\s*$/, '').split(/(?<!\\)&/);
  if (cells.length < 2 || !/\\\\(?:\[[^\]]*\])?\s*$/.test(text)) return <SymbolMath text={text} />;
  return <>{cells.map((cell, index) => (
    <Fragment key={index}>
      {index > 0 && ' · '}
      <SymbolMath text={cell.trim()} kind={index === 0 || index > 1 ? 'dimension' : 'mixed'} />
    </Fragment>
  ))}</>;
}
