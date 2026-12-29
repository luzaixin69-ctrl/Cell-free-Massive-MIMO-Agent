import {test} from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import {isSafeUrl, parseInline, parseMarkdown} from './markdown.ts';
import {shouldSubmitOnEnter} from './composer-keys.ts';

test('parseMarkdown renders fenced code blocks including aligned directory trees', () => {
  const md = [
    '当前项目目录结构如下：',
    '',
    '```text',
    'project/',
    '├── Main_Document.tex',
    '├── figures/',
    '│   └── fig1_se.pdf',
    '└── src/',
    '    └── sim.m',
    '```',
  ].join('\n');

  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(blocks[1].type, 'code');
  if (blocks[1].type === 'code') {
    assert.equal(blocks[1].lang, 'text');
    assert.equal(blocks[1].closed, true);
    assert.equal(
      blocks[1].content,
      [
        'project/',
        '├── Main_Document.tex',
        '├── figures/',
        '│   └── fig1_se.pdf',
        '└── src/',
        '    └── sim.m',
      ].join('\n'),
    );
  }
});

test('parseMarkdown supports streaming unclosed fenced code blocks safely', () => {
  const partial1 = '正在输出代码：\n```matlab\nN = 64;\nH = randn(N, K);';
  const blocks1 = parseMarkdown(partial1);
  assert.equal(blocks1.length, 2);
  assert.equal(blocks1[1].type, 'code');
  if (blocks1[1].type === 'code') {
    assert.equal(blocks1[1].lang, 'matlab');
    assert.equal(blocks1[1].closed, false);
    assert.equal(blocks1[1].content, 'N = 64;\nH = randn(N, K);');
  }

  const partialJustOpened = '```python';
  const blocks2 = parseMarkdown(partialJustOpened);
  assert.equal(blocks2.length, 1);
  assert.equal(blocks2[0].type, 'code');
  if (blocks2[0].type === 'code') {
    assert.equal(blocks2[0].lang, 'python');
    assert.equal(blocks2[0].closed, false);
    assert.equal(blocks2[0].content, '');
  }
});

test('parseMarkdown handles headings, lists (including nested), quotes, and tables', () => {
  const md = [
    '## 仿真参数核对',
    '',
    '- 接入点数量 `M = 40`',
    '  - 分布方式：**随机均匀分布**',
    '- 用户数量 `K = 10`',
    '',
    '1. 先运行 `init_channel.m`',
    '2. 再运行 `main_sim.m`',
    '',
    '> 注意：保持与论文 Table I 一致。',
    '',
    '| 参数 | 符号 | 取值 |',
    '| :--- | :---: | ---: |',
    '| 载波频率 | `f_c` | 3.5 GHz |',
    '| 管道测试 | `a | b` | 10 \\| 20 |',
  ].join('\n');

  const blocks = parseMarkdown(md);
  assert.equal(blocks.map((b) => b.type).join(','), 'heading,list,list,blockquote,table');

  const heading = blocks[0];
  assert.equal(heading.type, 'heading');
  if (heading.type === 'heading') {
    assert.equal(heading.level, 2);
  }

  const ul = blocks[1];
  assert.equal(ul.type, 'list');
  if (ul.type === 'list') {
    assert.equal(ul.ordered, false);
    assert.equal(ul.items.length, 2);
    assert.equal(ul.items[0].children.length, 1);
    assert.equal(ul.items[0].children[0].type, 'list');
  }

  const ol = blocks[2];
  assert.equal(ol.type, 'list');
  if (ol.type === 'list') {
    assert.equal(ol.ordered, true);
    assert.equal(ol.start, 1);
    assert.equal(ol.items.length, 2);
  }

  const table = blocks[4];
  assert.equal(table.type, 'table');
  if (table.type === 'table') {
    assert.deepEqual(table.alignments, ['left', 'center', 'right']);
    assert.equal(table.headers.length, 3);
    assert.equal(table.rows.length, 2);
    assert.deepEqual(table.rows[1][1], [{type: 'code', value: 'a | b'}]);
    assert.deepEqual(table.rows[1][2], [{type: 'text', value: '10 | 20'}]);
  }
});

test('parseInline protects scientific identifiers and blocks XSS / unsafe URLs', () => {
  // Scientific snake_case identifiers must not be mangled into emphasis
  const sci = parseInline('信道变量 h_mk_est 与 snr_db_max 在 **核心公式** 中使用 `P_max`');
  assert.ok(sci.some((n) => n.type === 'text' && n.value.includes('h_mk_est 与 snr_db_max')));
  assert.ok(sci.some((n) => n.type === 'strong'));
  assert.ok(sci.some((n) => n.type === 'code' && n.value === 'P_max'));

  // Raw HTML stays literal text (React escapes text nodes; zero dangerouslySetInnerHTML)
  const xssText = '<script>alert(1)</script> <img src=x onerror=alert(2)>';
  const xssNodes = parseInline(xssText);
  assert.deepEqual(xssNodes, [{type: 'text', value: xssText}]);

  // Unsafe URL schemes are rejected while https/mailto remain allowed
  assert.equal(isSafeUrl('https://ieeexplore.ieee.org/document/123'), true);
  assert.equal(isSafeUrl('mailto:author@example.com'), true);
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('  JaVaScRiPt:alert(1)'), false);
  assert.equal(isSafeUrl('data:text/html,<script>alert(1)</script>'), false);

  const linkMix = parseInline(
    '[安全链接](https://example.com/a(1)) 和 [恶意链接](javascript:alert(1))',
  );
  assert.ok(
    linkMix.some(
      (n) => n.type === 'link' && n.href === 'https://example.com/a(1)' && n.text === '安全链接',
    ),
  );
  assert.ok(!linkMix.some((n) => n.type === 'link' && n.href.toLowerCase().includes('javascript')));

  // Unclosed inline backtick during streaming stays plain text
  const unclosedInline = parseInline('正在输入 `snr_db');
  assert.deepEqual(unclosedInline, [{type: 'text', value: '正在输入 `snr_db'}]);
});

test('shouldSubmitOnEnter handles Enter, Shift+Enter, modifiers, and Chinese IME safely', () => {
  const base = {
    key: 'Enter',
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 13,
    composing: false,
  };

  assert.equal(shouldSubmitOnEnter(base), true);
  assert.equal(shouldSubmitOnEnter({...base, shiftKey: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, ctrlKey: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, altKey: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, metaKey: true}), false);

  // Chinese IME composition guards
  assert.equal(shouldSubmitOnEnter({...base, isComposing: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, composing: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, keyCode: 229}), false);
  assert.equal(shouldSubmitOnEnter({...base, key: 'Process'}), false);

  // Non-Enter keys
  assert.equal(shouldSubmitOnEnter({...base, key: 'a', keyCode: 65}), false);
});

test('parseInline parses $...$ and \\(...\\) math without markdown emphasis interference', () => {
  // Subscripts h_{kl} and conjugate/Hermitian superscripts ^* / ^H stay intact inside math
  const inline1 = parseInline(
    '信道估计 $\\hat{\\mathbf{h}}_{kl}$ 与共轭转置 $h_{kl}^H$、共轭 $h_{kl}^*$ 均保持完整',
  );
  const mathNodes1 = inline1.filter((n) => n.type === 'math');
  assert.equal(mathNodes1.length, 3);
  assert.deepEqual(mathNodes1, [
    {type: 'math', content: '\\hat{\\mathbf{h}}_{kl}', display: false},
    {type: 'math', content: 'h_{kl}^H', display: false},
    {type: 'math', content: 'h_{kl}^*', display: false},
  ]);
  assert.ok(!inline1.some((n) => n.type === 'em' || n.type === 'strong'));

  // \(...\) and \[...\] inline forms
  const inline2 = parseInline('信干噪比 \\(\\text{SINR}_k\\) 以及内联展示 \\[\\sum_{l=1}^{L} \\beta_{kl}\\]');
  assert.deepEqual(
    inline2.filter((n) => n.type === 'math'),
    [
      {type: 'math', content: '\\text{SINR}_k', display: false},
      {type: 'math', content: '\\sum_{l=1}^{L} \\beta_{kl}', display: true},
    ],
  );

  // Math containing * inside bold/italic emphasis does not break the outer emphasis
  const nested = parseInline('**最优向量 $\\mathbf{w}_k^*$ 的闭式解** 与 *系数 $h_{kl}^*$ 的定义*');
  const strongNode = nested.find((n) => n.type === 'strong');
  const emNode = nested.find((n) => n.type === 'em');
  assert.ok(strongNode && strongNode.type === 'strong');
  assert.ok(
    strongNode.children.some((c) => c.type === 'math' && c.content === '\\mathbf{w}_k^*'),
  );
  assert.ok(emNode && emNode.type === 'em');
  assert.ok(emNode.children.some((c) => c.type === 'math' && c.content === 'h_{kl}^*'));
});

test('parseMarkdown parses single-line and multi-line $$...$$ and \\[...\\] math blocks', () => {
  const md = [
    '上行信干噪比表示为：',
    '$$',
    '\\text{SINR}_k = \\frac{p_k \\left|\\sum_{l=1}^{L} \\mathbf{v}_{kl}^H \\hat{\\mathbf{h}}_{kl}\\right|^2}{\\sum_{i \\neq k} p_i \\left|\\sum_{l=1}^{L} \\mathbf{v}_{kl}^H \\hat{\\mathbf{h}}_{il}\\right|^2 + \\sigma^2}',
    '$$',
    '',
    '单行块级公式：',
    '$$\\mathbf{R}_{kl} = \\beta_{kl} \\mathbf{I}_N$$',
    '',
    '\\[',
    '\\mathbf{C}_{kl} = \\mathbf{R}_{kl} - p_k \\tau_p \\mathbf{R}_{kl} \\mathbf{\\Psi}_{kl}^{-1} \\mathbf{R}_{kl}',
    '\\]',
  ].join('\n');

  const blocks = parseMarkdown(md);
  assert.equal(blocks.map((b) => b.type).join(','), 'paragraph,math,paragraph,math,math');

  if (blocks[1].type === 'math') {
    assert.equal(blocks[1].closed, true);
    assert.ok(blocks[1].content.includes('\\text{SINR}_k'));
  }
  if (blocks[3].type === 'math') {
    assert.equal(blocks[3].closed, true);
    assert.equal(blocks[3].content, '\\mathbf{R}_{kl} = \\beta_{kl} \\mathbf{I}_N');
  }
  if (blocks[4].type === 'math') {
    assert.equal(blocks[4].closed, true);
    assert.ok(blocks[4].content.includes('\\mathbf{\\Psi}_{kl}^{-1}'));
  }

  // Streaming unclosed block math
  const streaming = parseMarkdown('推导中：\n$$\n\\sum_{k=1}^K R_k');
  assert.equal(streaming.length, 2);
  assert.equal(streaming[1].type, 'math');
  if (streaming[1].type === 'math') {
    assert.equal(streaming[1].closed, false);
    assert.equal(streaming[1].content, '\\sum_{k=1}^K R_k');
  }
});

test('math parser protects code blocks, inline code, escaped \\$, and currency amounts', () => {
  // Fenced code blocks must keep $ and $$ untouched
  const fenced = parseMarkdown('```latex\n$\\hat{\\mathbf{h}}_{kl}$\n$$a + b$$\n```');
  assert.equal(fenced.length, 1);
  assert.equal(fenced[0].type, 'code');
  if (fenced[0].type === 'code') {
    assert.equal(fenced[0].content, '$\\hat{\\mathbf{h}}_{kl}$\n$$a + b$$');
  }

  // Inline code spans keep $ untouched
  const inlineCode = parseInline('在 LaTeX 中写 `$h_{kl}$` 或 `$$x = 1$$` 不会误渲染');
  assert.ok(!inlineCode.some((n) => n.type === 'math'));
  assert.equal(inlineCode.filter((n) => n.type === 'code').length, 2);

  // Escaped \$ keeps literal $ text
  const escaped = parseInline('预算为 \\$100，且 \\$a + b\\$ 是普通文本');
  assert.ok(!escaped.some((n) => n.type === 'math'));
  assert.deepEqual(escaped, [{type: 'text', value: '预算为 $100，且 $a + b$ 是普通文本'}]);

  // Currency amounts do not trigger false inline math, while genuine math later on the same line still parses
  const currency = parseInline('单价 $50 到 $100，而信道增益 $h_{kl}$ 正常解析');
  const mathOnly = currency.filter((n) => n.type === 'math');
  assert.deepEqual(mathOnly, [{type: 'math', content: 'h_{kl}', display: false}]);
  const textCombined = currency
    .filter((n) => n.type === 'text')
    .map((n) => (n.type === 'text' ? n.value : ''))
    .join('');
  assert.ok(textCombined.includes('$50 到 $100'));

  // Markdown table cells preserve | and \| inside math formulas
  const tableBlocks = parseMarkdown(
    [
      '| 表达式 | 含义 |',
      '| --- | --- |',
      '| $\\|\\mathbf{h}_{kl}\\|^2$ | 信道范数平方 |',
      '| $|\\mathbf{h}_{kl}^H \\mathbf{w}_k|^2$ | 有效信号功率 |',
    ].join('\n'),
  );
  assert.equal(tableBlocks.length, 1);
  assert.equal(tableBlocks[0].type, 'table');
  if (tableBlocks[0].type === 'table') {
    assert.deepEqual(tableBlocks[0].rows[0][0], [
      {type: 'math', content: '\\|\\mathbf{h}_{kl}\\|^2', display: false},
    ]);
    assert.deepEqual(tableBlocks[0].rows[1][0], [
      {type: 'math', content: '|\\mathbf{h}_{kl}^H \\mathbf{w}_k|^2', display: false},
    ]);
  }
});

test('KaTeX offline renderer renders Cell-Free Massive MIMO equations cleanly', () => {
  const expr =
    '\\text{SINR}_k = \\frac{p_k \\left|\\sum_{l=1}^L \\hat{\\mathbf{h}}_{kl}^H \\mathbf{w}_{kl}\\right|^2}{\\sum_{i \\neq k} p_i \\left|\\sum_{l=1}^L \\hat{\\mathbf{h}}_{kl}^H \\mathbf{w}_{il}\\right|^2 + \\sigma^2}';
  const html = katex.renderToString(expr, {
    displayMode: true,
    throwOnError: false,
    strict: 'ignore',
    trust: false,
  });
  assert.ok(html.includes('katex-display'));
  assert.ok(html.includes('SINR'));
  assert.ok(!html.includes('katex-error'));
});
