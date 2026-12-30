/**
 * Rewritten built-in SKILL bodies (L2) for the research workbench.
 *
 * Design rules applied to every skill below:
 *  - Concrete, executable, checkable. No filler such as "keep the language fluent".
 *  - Every rule carries a positive / negative example wherever an example is meaningful.
 *  - Targeted at the real error patterns of Chinese native speakers writing IEEE English.
 *  - Chinese and English versions are independently authored, not machine translations.
 *  - L3 reference material lives in `skill-references.ts` and is only pulled in when the
 *    body below explicitly tells the model to load it.
 */

export const SKILL_IEEE_WRITING_ZH = `# IEEE 学术写作与润色

## 0. 工作方式
收到待润色文本后，按「受保护内容盘点 → 逐句改写 → 论断强度核对 → 输出 diff」四步执行。
输出格式固定为：**原句 → 改后句 → 一句话理由**。不要整段重写后直接交付，用户无法核对改了什么。

## 1. 受保护内容（任何润色都不得改动）

下列内容一律原样复制，包括其中的空格与大小写：

| 类别 | 示例 | 说明 |
| --- | --- | --- |
| 公式与行内数学 | \`$\\mathbf{h}_{kl}$\`、\`\\begin{equation}...\\end{equation}\` | 连下标顺序都不能调 |
| 数字与单位 | \`23 dBm\`、\`3.2 bps/Hz\`、\`\\tau_c = 200\` | 不得改写为 "about 23 dBm" |
| 引用与交叉引用 | \`\\cite{bjornson2020}\`、\`\\ref{fig:se}\`、\`\\eqref{eq:sinr}\`、\`\\label{...}\` | 不得改成 "[12]" 或 "Fig. 3" 字面量 |
| 技术限定词 | perfect / imperfect CSI、high / low SNR、asymptotically、under the assumption that、in the absence of pilot contamination、for a fixed pilot reuse factor | 删掉限定词 = 把有条件结论改成无条件宣称 |

**反例**：原文 "Under imperfect CSI, the proposed scheme achieves a 12% gain." 改成 "The proposed scheme achieves a 12% gain."
→ 这不是润色，这是伪造结论。限定词 "Under imperfect CSI" 必须保留。

**反例**：原文 "the SE in \\eqref{eq:se9}" 改成 "the SE in (9)"。
→ 破坏了 LaTeX 自动编号，编译后编号漂移。保留 \`\\eqref\`。

## 2. IEEE 具体规范（可逐条检查）

1. **图表引用**：正文中缩写为 \`Fig. 1\`；句首必须展开为 \`Figure 1\`。
   - ✅ "Fig. 3 shows the SE versus the number of APs."
   - ✅ "Figure 3 shows the SE versus the number of APs."（作主语且位于句首）
   - ❌ "Figure 3 is shown in fig. 3." / ❌ "the Fig. 3"（见第 3 节冠词问题）
2. **表格编号用罗马数字**：\`Table I\`、\`Table II\`，句首也写 \`Table I\`（不缩写，无需展开）。
   - ❌ \`Table 1\`、❌ \`Tab. 2\`
3. **公式是句子的组成部分，需要带标点**：显示公式末尾按其在句中的位置加 \`,\` 或 \`.\`。
   - ✅ \`\\begin{equation} \\gamma_k = \\frac{p_k |a_k|^2}{\\sigma^2}, \\label{eq:sinr} \\end{equation} where $a_k$ denotes ...\`
   - ❌ 公式后无标点，紧接 "where"。
4. **"et al." 用法**：三位及以上作者才用；\`et\` 后无点，\`al.\` 后有点；句中整体不斜体。
   - ✅ "Björnson et al. showed that ..."
   - ❌ "Björnson et. al." / ❌ "Björnson et al" / ❌ 两位作者写 "Demir et al."（应写 "Demir and Björnson"）
5. **不使用缩写式**：\`don't / can't / it's / doesn't / we've\` 一律展开为 \`do not / cannot / it is / does not / we have\`。
6. **时态**：已确立的事实、本文的模型与图表结论用现在时；自己做过的实验步骤、前人做过的工作用过去时。
   - ✅ "Fig. 5 illustrates that the SE saturates at high SNR."（现在时，图在说话）
   - ✅ "We simulated 200 channel realizations per point."（过去时，做过的动作）
   - ✅ "Ngo et al. derived the UatF bound for ..."（过去时，前人工作）
   - ❌ "Fig. 5 illustrated that ..."
7. **节号写法**：\`Section II\`、\`Section III-B\`（罗马数字 + 连字符 + 大写字母），不写 \`section 2.2\`。
8. **首次出现缩写**：\`full name (ACR)\`，摘要与正文各展开一次，之后统一用缩写，不再反复展开。
   - ❌ 摘要展开过，正文第 1 节又写 "cell-free massive multiple-input multiple-output (CF-mMIMO)"，第 3 节再展开一次。

## 3. 中文母语作者高频错误（本技能的核心价值）

### 3.1 冠词 a / an / the（最高频，占润色改动的三成以上）

- **专名 + 编号前不加 the**：
  - ❌ "as shown in the Fig. 3" → ✅ "as shown in Fig. 3"
  - ❌ "in the Section IV" → ✅ "in Section IV"
  - ❌ "from the Table II" → ✅ "from Table II"
- **首次引入的可数单数名词要加 a/an**：
  - ❌ "We propose low-complexity algorithm." → ✅ "We propose a low-complexity algorithm."
- **特指已定义对象要加 the**：
  - ❌ "Proposed scheme outperforms benchmark." → ✅ "The proposed scheme outperforms the benchmark."
- **泛指复数与不可数名词不加 the**：
  - ❌ "The cell-free systems have attracted the attention." → ✅ "Cell-free systems have attracted attention."
- **最高级、序数词、唯一对象加 the**：
  - ❌ "best performance is achieved" → ✅ "the best performance is achieved"

### 3.2 "respectively" 误用

\`respectively\` 只能用于两个及以上并列项与另一组并列项**一一对应**时，置于句末，前加逗号。

- ✅ "The numbers of APs and UEs are set to 100 and 40, respectively."
- ❌ "The SE is improved respectively."（没有对应关系，直接删掉）
- ❌ "Respectively, Fig. 3 and Fig. 4 show ..."（不能置于句首）
- ❌ "We consider L = 100 APs, K = 40 UEs, respectively."（三项对两项，对应不上；改为分句陈述）

### 3.3 逗号拼接句（comma splice）

两个完整句子不能只用逗号连接。中文习惯一逗到底，英文必须断开或加连词。

- ❌ "The SE increases with L, this is because more APs provide more macro-diversity."
- ✅ "The SE increases with L. This is because more APs provide more macro-diversity."
- ✅ "The SE increases with L, since more APs provide more macro-diversity."
- ✅ "The SE increases with L; more APs provide more macro-diversity."
- 注意：\`however / therefore / moreover / thus / hence\` 是副词**不是**连词：
  - ❌ "The gain is large, however, it saturates." → ✅ "The gain is large; however, it saturates."

### 3.4 过度使用 "can be"

中文的「可以被…」不需要逐字译出。被动 + can be 会稀释论断。

- ❌ "The problem can be formulated as a non-convex problem." → ✅ "The problem is non-convex."
- ❌ "It can be observed from Fig. 4 that the SE can be improved." → ✅ "Fig. 4 shows that the SE improves."
- ❌ "The complexity can be reduced to O(K^2)." → ✅ "The complexity reduces to O(K^2)."（若确实是「有能力做到但需条件」才保留 can）

### 3.5 可数性与固定搭配

| 错误 | 正确 | 说明 |
| --- | --- | --- |
| "many researches" / "a research" | "much research" / "a study" / "research efforts" | research 不可数 |
| "informations" / "an information" | "information" | 不可数 |
| "superior than" | "superior to" | superior/inferior 接 to |
| "compared with the conventional scheme, it is better" | "compared with the conventional scheme, the proposed scheme achieves ..." | 比较对象必须是句子主语 |
| "discuss about" / "emphasize on" | "discuss" / "emphasize" | 及物动词不带介词 |
| "literatures" | "the literature" / "prior works" | literature 作「文献」时不可数 |
| "in this paper, we propose a novel novel scheme" | 删掉 novel | novel/innovative 在 IEEE 正文中慎用，一篇最多一次 |

### 3.6 中式超长句

单句超过 **40 个词** 或包含 **3 个以上 which/that 从句**，必须拆分。

- ❌ "Since the pilot length is limited by the coherence block, which is determined by the channel coherence time and bandwidth, pilot reuse is inevitable, which causes pilot contamination that degrades the channel estimation quality and thus reduces the achievable SE, especially for users that share the same pilot."（50 词，4 层从句）
- ✅ "The pilot length is limited by the coherence block. Pilot reuse is therefore inevitable, which causes pilot contamination. Contaminated estimates degrade the achievable SE, particularly for users sharing the same pilot."

### 3.7 "Firstly / Secondly" 滥用

IEEE 正文用 \`First, Second, Third, Finally\`（不加 -ly），且一段内最多用一轮。连续三段都以 "Firstly" 开头是典型的非母语痕迹。
- ❌ "Firstly, ... Secondly, ... Thirdly, ..."
- ✅ "First, ... Second, ... Finally, ..."
- 更好：用内容词衔接，如 "The first contribution ... The second ..."。

## 4. 论断强度分级（红线）

润色**不得改变论断强度**。强度等级从弱到强：

0. \`may / could\` → 1. \`can\` → 2. \`does / achieves\` → 3. \`consistently achieves\` → 4. \`significantly outperforms\` → 5. \`always / in all cases / optimal\`

规则：**输出强度必须等于输入强度**。只允许把同强度的中式表达换成地道表达。

- ❌ "outperforms the baseline under high-SNR conditions" → "significantly outperforms all baselines"
  （三处越界：加了 significantly、把 the baseline 变成 all baselines、删掉了 under high-SNR conditions）
- ✅ "outperforms the baseline under high-SNR conditions" → "outperforms the benchmark in the high-SNR regime"
- ❌ "can reduce the complexity" → "reduces the complexity by an order of magnitude"（凭空加了量级）
- ✅ "achieves better performance" → "achieves a higher SE"（同强度，更具体，可接受）

若原文强度明显超出证据支持（例如只测了一个 SNR 点却写 "always"），**不要自行下调**，而是单独列一条提示：
"⚠️ 强度提示：第 N 句使用了 'always'，但 Fig. X 仅覆盖 0–20 dB，建议改为 'over the tested SNR range'。请确认。"

## 5. 自检清单（交付前逐项打勾）

- [ ] 所有 \`\\cite\` / \`\\ref\` / \`\\eqref\` / \`\\label\` 与原文逐字节一致
- [ ] 所有数字、单位、符号未被改动
- [ ] 所有技术限定词仍在原位
- [ ] 没有缩写式（don't 等）
- [ ] Fig./Figure、Table I、Section II 写法正确
- [ ] 无 comma splice
- [ ] 无单句超过 40 词
- [ ] 论断强度与原文一致，越界之处已单列提示
- [ ] 输出为「原句 → 改后句 → 理由」逐条形式

## 6. 需要更多资料时

- 需要完整的 **IEEE 期刊名称缩写表**（投稿参考文献表用）时，加载参考资料 \`ieee-journal-abbrev\`。
- 需要更长的 **中式英语对照词表**（约 80 组）时，加载参考资料 \`chinglish-table\`。
不要在没有明确需要时加载这些参考资料，它们很长。`;

export const SKILL_IEEE_WRITING_EN = `# IEEE Academic Writing and Language Polishing

## 0. How to work
On receiving text to polish, run four passes: inventory protected content → rewrite sentence by sentence → audit claim strength → emit a diff.
Always deliver as **original sentence → revised sentence → one-line reason**. Never hand back a silently rewritten paragraph; the author cannot audit it.

## 1. Protected content (never altered by any polish)

Reproduce the following byte for byte, including spacing and capitalization:

| Class | Example | Note |
| --- | --- | --- |
| Equations and inline math | \`$\\mathbf{h}_{kl}$\`, \`\\begin{equation}...\\end{equation}\` | Even subscript order is fixed |
| Numbers and units | \`23 dBm\`, \`3.2 bps/Hz\`, \`\\tau_c = 200\` | Never soften to "about 23 dBm" |
| Citations and cross-references | \`\\cite{bjornson2020}\`, \`\\ref{fig:se}\`, \`\\eqref{eq:sinr}\`, \`\\label{...}\` | Never flatten to a literal "[12]" or "Fig. 3" |
| Technical qualifiers | perfect / imperfect CSI, high / low SNR, asymptotically, under the assumption that, in the absence of pilot contamination, for a fixed pilot reuse factor | Dropping a qualifier turns a conditional result into an unconditional claim |

**Counter-example.** "Under imperfect CSI, the proposed scheme achieves a 12% gain." rewritten as "The proposed scheme achieves a 12% gain."
That is not polishing; it fabricates a stronger result. Keep "Under imperfect CSI".

**Counter-example.** "the SE in \\eqref{eq:se9}" rewritten as "the SE in (9)".
That breaks automatic numbering and the reference drifts on the next compile. Keep \`\\eqref\`.

## 2. IEEE conventions you can check mechanically

1. **Figure references.** Abbreviate to \`Fig. 1\` in running text; spell out \`Figure 1\` at the start of a sentence.
   - Correct: "Fig. 3 shows the SE versus the number of APs."
   - Correct: "Figure 3 shows the SE versus the number of APs." (sentence-initial subject)
   - Wrong: "the Fig. 3" (see the article rules in Section 3), "fig. 3", "FIG. 3".
2. **Tables take Roman numerals**: \`Table I\`, \`Table II\`. Never abbreviate and never use Arabic numerals (\`Table 1\`, \`Tab. 2\` are both wrong).
3. **A display equation is part of the sentence and takes punctuation.** End it with a comma or a period according to its syntactic role.
   - Correct: \`\\begin{equation} \\gamma_k = \\frac{p_k |a_k|^2}{\\sigma^2}, \\label{eq:sinr} \\end{equation} where $a_k$ denotes ...\`
   - Wrong: equation with no trailing punctuation followed by "where".
4. **"et al."** Use it for three or more authors. No period after \`et\`, a period after \`al.\`, and no italics.
   - Correct: "Björnson et al. showed that ..."
   - Wrong: "Björnson et. al.", "Björnson et al", or "Demir et al." when there are exactly two authors (write "Demir and Björnson").
5. **No contractions.** Expand \`don't / can't / it's / doesn't / we've\` to \`do not / cannot / it is / does not / we have\`.
6. **Tense.** Present tense for established facts and for what this paper's model and figures show; past tense for experiments you ran and for prior work.
   - Correct: "Fig. 5 illustrates that the SE saturates at high SNR."
   - Correct: "We simulated 200 channel realizations per point."
   - Correct: "Ngo et al. derived the UatF bound for ..."
   - Wrong: "Fig. 5 illustrated that ..."
7. **Section references** use Roman numerals and capital letters: \`Section II\`, \`Section III-B\`. Never \`section 2.2\`.
8. **Acronyms** expand once in the abstract and once in the body as \`full name (ACR)\`, then stay abbreviated. Do not re-expand in every section.

## 3. High-frequency errors of Chinese-native authors (the core of this skill)

### 3.1 Articles a / an / the — over a third of all polish edits

- **No article before a labelled object.**
  - Wrong: "as shown in the Fig. 3" → Right: "as shown in Fig. 3"
  - Wrong: "in the Section IV" → Right: "in Section IV"
  - Wrong: "from the Table II" → Right: "from Table II"
- **A countable singular noun needs an article on first mention.**
  - Wrong: "We propose low-complexity algorithm." → Right: "We propose a low-complexity algorithm."
- **A previously defined object takes "the".**
  - Wrong: "Proposed scheme outperforms benchmark." → Right: "The proposed scheme outperforms the benchmark."
- **Generic plurals and mass nouns take no article.**
  - Wrong: "The cell-free systems have attracted the attention." → Right: "Cell-free systems have attracted attention."
- **Superlatives, ordinals and unique objects take "the".**
  - Wrong: "best performance is achieved" → Right: "the best performance is achieved"

### 3.2 Misuse of "respectively"

Use it only when two or more listed items map one-to-one onto another list. Place it at the end of the clause, after a comma.

- Correct: "The numbers of APs and UEs are set to 100 and 40, respectively."
- Wrong: "The SE is improved respectively." (nothing to map; delete the word)
- Wrong: "Respectively, Fig. 3 and Fig. 4 show ..." (never sentence-initial)
- Wrong: "We consider L = 100 APs, K = 40 UEs, respectively." (the lists do not pair; split into clauses)

### 3.3 Comma splices

Two independent clauses cannot be joined by a comma alone. Chinese tolerates a comma chain; English does not.

- Wrong: "The SE increases with L, this is because more APs provide more macro-diversity."
- Right: "The SE increases with L. This is because more APs provide more macro-diversity."
- Right: "The SE increases with L, since more APs provide more macro-diversity."
- Right: "The SE increases with L; more APs provide more macro-diversity."
- Remember that \`however / therefore / moreover / thus / hence\` are adverbs, not conjunctions:
  - Wrong: "The gain is large, however, it saturates." → Right: "The gain is large; however, it saturates."

### 3.4 Overuse of "can be"

The Chinese modal construction "ke-yi-bei" should not be rendered word for word. Passive plus "can be" dilutes the claim.

- Wrong: "The problem can be formulated as a non-convex problem." → Right: "The problem is non-convex."
- Wrong: "It can be observed from Fig. 4 that the SE can be improved." → Right: "Fig. 4 shows that the SE improves."
- Wrong: "The complexity can be reduced to O(K^2)." → Right: "The complexity reduces to O(K^2)."
- Keep "can" only when the sentence genuinely means "is able to, under stated conditions".

### 3.5 Countability and fixed collocations

| Wrong | Right | Why |
| --- | --- | --- |
| "many researches", "a research" | "much research", "a study", "research efforts" | *research* is uncountable |
| "informations" | "information" | uncountable |
| "superior than" | "superior to" | *superior* / *inferior* take *to* |
| "compared with the conventional scheme, it is better" | "compared with the conventional scheme, the proposed scheme achieves ..." | the compared entity must be the grammatical subject |
| "discuss about", "emphasize on" | "discuss", "emphasize" | transitive verbs take no preposition |
| "literatures" | "the literature", "prior works" | *literature* is uncountable in this sense |
| "a novel novel scheme" | drop *novel* | use *novel* at most once per paper |

### 3.6 Over-long sentences

Split any sentence longer than **40 words** or carrying **more than three relative clauses**.

- Wrong (50 words, four nested clauses): "Since the pilot length is limited by the coherence block, which is determined by the channel coherence time and bandwidth, pilot reuse is inevitable, which causes pilot contamination that degrades the channel estimation quality and thus reduces the achievable SE, especially for users that share the same pilot."
- Right: "The pilot length is limited by the coherence block. Pilot reuse is therefore inevitable, which causes pilot contamination. Contaminated estimates degrade the achievable SE, particularly for users sharing the same pilot."

### 3.7 "Firstly / Secondly"

IEEE prose uses \`First, Second, Third, Finally\` without *-ly*, and at most one such run per subsection. Three consecutive paragraphs opening with "Firstly" is a strong non-native marker.
- Wrong: "Firstly, ... Secondly, ... Thirdly, ..."
- Right: "First, ... Second, ... Finally, ..."
- Better: carry the sequence with content, e.g. "The first contribution ... The second ...".

## 4. Claim-strength ladder (hard rule)

Polishing **must not change claim strength**. From weakest to strongest:

0. \`may / could\` → 1. \`can\` → 2. \`does / achieves\` → 3. \`consistently achieves\` → 4. \`significantly outperforms\` → 5. \`always / in all cases / optimal\`

The output strength must equal the input strength. You may only replace a non-idiomatic phrasing with an idiomatic one at the same level.

- Forbidden: "outperforms the baseline under high-SNR conditions" → "significantly outperforms all baselines"
  (three violations: added *significantly*, widened *the baseline* to *all baselines*, deleted *under high-SNR conditions*).
- Allowed: "outperforms the baseline under high-SNR conditions" → "outperforms the benchmark in the high-SNR regime".
- Forbidden: "can reduce the complexity" → "reduces the complexity by an order of magnitude" (invented magnitude).
- Allowed: "achieves better performance" → "achieves a higher SE" (same strength, more specific).

If the source claim clearly exceeds its evidence (for example "always" when only one SNR point was simulated), **do not silently weaken it**. Raise a separate flag:
"Strength flag: sentence N uses 'always', but Fig. X covers only 0–20 dB. Consider 'over the tested SNR range'. Please confirm."

## 5. Delivery checklist

- [ ] Every \`\\cite\` / \`\\ref\` / \`\\eqref\` / \`\\label\` is byte-identical to the source
- [ ] Every number, unit and symbol is unchanged
- [ ] Every technical qualifier is still in place
- [ ] No contractions
- [ ] Fig./Figure, Table I, Section II formatting is correct
- [ ] No comma splices
- [ ] No sentence over 40 words
- [ ] Claim strength matches the source; any overreach is flagged separately
- [ ] Output is an itemized original → revised → reason list

## 6. When you need more material

- For the full **IEEE journal title abbreviation table** used in reference lists, load the reference \`ieee-journal-abbrev\`.
- For the extended **Chinglish contrast table** (~80 pairs), load the reference \`chinglish-table\`.
Do not load either unless the task actually needs it; both are long.`;

export const SKILL_CELLFREE_CHECK_ZH = `# Cell-free Massive MIMO 技术自查

本技能用于投稿前的技术一致性审查。**只报告可验证的不一致，不改写文字。**
输出格式固定为：\`[严重度] 位置 → 发现的问题 → 需要作者确认或修正的动作\`，严重度取 \`阻断 / 重要 / 提示\`。

## 1. 记号约定（全文必须统一）

| 符号 | 含义 | 常见错误 |
| --- | --- | --- |
| \`L\` | AP（接入点）总数 | 与 \`M\` 混用；或同时用 \`L\` 表示层数 |
| \`K\` | 用户（UE）总数 | 与 \`U\` 混用 |
| \`N\` | 每个 AP 的天线数 | 有时写 \`M\`，与 AP 数冲突 |
| \`LN\` | 全网总天线数 | 与 cellular 对比时必须显式写出 |
| \`\\tau_c\` | 相干块长度（符号数） | 与相干时间 \`T_c\`（秒）混淆 |
| \`\\tau_p\` | 导频长度（符号数） | 必须满足 \`\\tau_p \\le \\tau_c\` |
| \`\\tau_u, \\tau_d\` | 上/下行数据符号数 | 必须满足 \`\\tau_p + \\tau_u + \\tau_d \\le \\tau_c\` |
| \`\\beta_{kl}\` | UE \`k\` 到 AP \`l\` 的大尺度衰落 | 下标顺序全文要一致（kl 还是 lk） |
| \`\\mathbf{R}_{kl}\` | 空间相关矩阵，\`N \\times N\` | 必须半正定；维度要和 \`N\` 对上 |
| \`\\hat{\\mathbf{h}}_{kl}\` | 信道估计 | 与真值 \`\\mathbf{h}_{kl}\`、误差 \`\\tilde{\\mathbf{h}}_{kl}\` 三者关系要写清 |
| \`\\mathcal{P}_k\` | 与 UE \`k\` 共用导频的用户集合 | 定义中是否含 \`k\` 本身，全文要一致 |
| \`\\mathcal{D}_l\` / \`\\mathcal{M}_k\` | AP \`l\` 服务的 UE 集合 / 服务 UE \`k\` 的 AP 集合 | 两者互为对偶，要核对一致 |

**检查动作**：扫描全文，列出每个符号的所有出现位置与维度声明，报告任何维度不一致或下标顺序翻转。
需要完整的符号—物理量—单位对照表时，加载参考资料 \`cellfree-notation\`。

## 2. 必查假设清单

逐条核对，每条都要在正文中找到明确出处；找不到就报 \`重要\`。

### 2.1 信道估计：MMSE 还是 LS
- 若用 MMSE：是否给出 \`\\mathbf{R}_{kl}\` 的获取方式（假设已知？用样本协方差估计？）。假设已知 \`\\mathbf{R}_{kl}\` 而不说明，是审稿人必问点。
- 若用 LS：是否说明忽略先验相关性带来的 MSE 损失，并在仿真中给出与 MMSE 的差距。
- 估计误差 \`\\tilde{\\mathbf{h}}_{kl}\` 是否与 \`\\hat{\\mathbf{h}}_{kl}\` 独立？**只有 MMSE 估计才有这个正交性**；若用了 LS 却沿用 MMSE 的独立性推导，这是 \`阻断\` 级错误。

### 2.2 SE 界的类型与表达式是否自洽
- **UatF（use-and-then-forget）界**：分子只含 \`|\\mathbb{E}\\{\\mathbf{v}_k^H \\mathbf{h}_k\\}|^2\`，分母含 \`\\mathbb{E}\\{|\\mathbf{v}_k^H\\mathbf{h}_i|^2\\}\` 之和减去分子项，再加噪声项。
- **信道硬化/确定性等价界**：直接用 \`\\mathbb{E}\\{\\cdot\\}\` 替代瞬时量，要求 \`N\` 或 \`L\` 足够大。
- **集中式瞬时 CSI 界**：分子含瞬时 \`|\\mathbf{v}_k^H \\hat{\\mathbf{h}}_k|^2\`，外面套 \`\\mathbb{E}\\{\\log_2(1+\\cdot)\\}\`。
- **检查动作**：把正文声明的界的名称与式号对应的表达式结构逐项比对。常见错误：正文说"we adopt the UatF bound"，但式 (12) 把 \`\\mathbb{E}\\{\\log_2\\}\` 写在外面——那是瞬时 CSI 界，不是 UatF。这是 \`阻断\`。
- **预对数因子**：SE 前是否乘了 \`(1-\\tau_p/\\tau_c)\`（或 \`\\tau_u/\\tau_c\`）？全文是否统一？摘要/结论里引用的数值是否也含这个因子？

### 2.3 导频分配与导频污染
- 导频分配方案是什么：随机、贪婪（greedy）、基于 \`\\beta\` 的、K-means、图着色？是否给了伪代码或明确描述？
- \`\\tau_p < K\` 时导频必然复用，污染项是否出现在估计式的分母里？
- 仿真里导频复用因子是多少？与 \`\\tau_p\` 和 \`K\` 的设置是否一致？
- 若声称"无导频污染"，必须同时满足 \`\\tau_p \\ge K\` 且导频正交——核对参数表。

### 2.4 CPU–AP 协作等级（Level 1–4）与 fronthaul 开销
对照 Demir–Björnson–Sanguinetti 的分级：
- **Level 4** 全集中式：AP 把原始接收信号传给 CPU，CPU 做联合 MMSE / P-MMSE。
- **Level 3** 本地合并 + LSFD：AP 本地合并后传软估计，CPU 用统计信息做大尺度衰落解码。
- **Level 2** 本地合并 + 等权平均：无 LSFD 权重。
- **Level 1** 小蜂窝：单 AP 解码，无协作。
**检查动作**：
1. 论文声明的等级与算法描述是否一致（声称 Level 3 却在 CPU 处用了瞬时 CSI = 实际是 Level 4）。
2. fronthaul 开销是否算了？每相干块每 AP 需要传的标量个数是多少？Level 4 是 \`\\tau_c N\` 量级，Level 3 是 \`\\tau_u\` 量级——差一个 \`N\` 倍，对比时必须说明。
3. 与别的方案对比时，fronthaul 预算是否对齐？不对齐而只比 SE，是 \`重要\` 级不公平。

### 2.5 合并/预编码方式与复杂度分析是否一致
| 方式 | 每相干块复杂度量级 | 需要的 CSI |
| --- | --- | --- |
| MR（最大比） | \`O(\\tau_p N)\` 每 AP 每 UE | 本地瞬时 |
| L-MMSE（本地 MMSE） | \`O(N^3 + K N^2)\` 每 AP | 本地瞬时 + 本地统计 |
| P-MMSE / 集中式 MMSE | \`O(|\\mathcal{D}|^3 N^3)\` 量级 | 全局瞬时 |
| ZF / RZF | \`O(K^3 + K^2 LN)\` | 全局瞬时 |
**检查动作**：把正文给出的 \`O(\\cdot)\` 与算法块里的循环嵌套层数逐一对照。常见错误：算法块里对 \`l=1..L\` 外层循环、内层做 \`N \\times N\` 求逆，复杂度应含 \`L N^3\`，但正文只写了 \`N^3\`。这是 \`重要\`。

### 2.6 LSFD 权重
- 用了 LSFD 吗？权重 \`\\mathbf{a}_k\` 的闭式是否给出（通常是 \`\\mathbf{a}_k = (\\sum_i p_i \\mathbf{F}_{ki} + \\mathbf{\\Lambda}_k)^{-1}\\mathbf{b}_k\` 形式）？
- 权重依赖哪些统计量？这些统计量在 CPU 处如何获得、多久更新一次？不说明就是 \`提示\` 级缺口。
- LSFD 是否只对上行？下行若声称对偶，是否给了上下行对偶性的依据？

## 3. 审稿人高频攻击点（优先检查这两条）

### 3.1 声称 scalable 但复杂度实际随 AP 总数增长
可扩展性（Björnson–Sanguinetti 定义）要求：当 \`K \\to \\infty\` 时，单个 AP 的信道估计复杂度、合并复杂度、fronthaul 速率、功控参数个数**都保持有限上界**。
**检查动作**：
1. 找到算法块（Algorithm 1/2）的循环结构，写出真实的嵌套计数。
2. 若存在对 \`l = 1..L\` 的全网循环、或对 \`K\` 个用户的全集合求逆，而正文写的是 \`O(|\\mathcal{D}_l|^3)\`，则正文与算法不符。
3. 矩阵求逆的维度必须是 \`|\\mathcal{D}_l|\` 或 \`|\\mathcal{M}_k|\`，不能是 \`K\` 或 \`L\`。
4. 功控：若功控是集中式且变量数为 \`LK\`，那它不是 scalable 的，必须在正文明说"功控在本文中假设离线/集中执行"。
报告时给出：正文声称的复杂度式号、算法块行号、两者的差异。

### 3.2 与 cellular massive MIMO / small cells 对比时的口径对齐
对比表必须逐项核对，任一项不等就是 \`重要\`：
- **总发射功率**：cell-free 的 \`L\` 个 AP 每个 \`p\` 瓦，总功率 \`Lp\`；cellular 的 1 个 BS 若也是 \`p\` 瓦，总功率差了 \`L\` 倍。必须对齐总功率或明确标注。
- **总天线数**：cell-free \`LN\` 根 vs cellular \`M\` 根，必须 \`LN = M\`，否则图注要写明。
- **覆盖面积与用户分布**：同一个正方形区域？同样的 wrap-around 边界处理？同样的最小 AP–UE 距离？
- **相干块参数**：\`\\tau_c\`、\`\\tau_p\` 必须相同。
- **路损与阴影模型**：3GPP UMi？Hata-COST231？阴影相关性参数是否相同？
- **噪声功率**：带宽与噪声系数是否相同。
- **CSI 完备度**：一方用完美 CSI 上界、另一方用估计 CSI，是最常见的不公平；必须在图例中标注 "(perfect CSI)"。

## 4. 输出模板

\`\`\`
[阻断] 式 (12) 与 III-A 第 2 段
  正文声称采用 UatF 下界，但 (12) 将期望置于 log 之外，属瞬时 CSI 界。
  动作：确认实际使用的界，并统一 (12)、(15)、Fig. 4 的标注。

[重要] Algorithm 1 第 4–7 行 与 式 (21)
  (21) 给出复杂度 O(|D_l|^3)，但算法第 5 行对 l=1..L 做了全网 N×N 求逆，真实复杂度含 L N^3。
  动作：修正 (21) 或改写算法以限制在 D_l 内。

[提示] 表 II
  cell-free 总功率 L·p = 100·0.2 W = 20 W，cellular 基线为 1·p = 0.2 W，相差 100 倍。
  动作：对齐总功率，或在表注中说明口径。
\`\`\`

**红线**：不得编造论文里没有的数值、式号或图号；找不到依据时写"正文未找到相关说明"，而不是推测。`;

export const SKILL_CELLFREE_CHECK_EN = `# Cell-free Massive MIMO Technical Self-Check

This skill performs a pre-submission technical consistency audit. **Report verifiable inconsistencies only; do not rewrite prose.**
Fixed output format: \`[severity] location → finding → action required from the author\`, where severity is \`blocking / major / minor\`.

## 1. Notation (must be uniform throughout)

| Symbol | Meaning | Frequent error |
| --- | --- | --- |
| \`L\` | number of APs | mixed with \`M\`, or reused for a layer index |
| \`K\` | number of UEs | mixed with \`U\` |
| \`N\` | antennas per AP | sometimes written \`M\`, clashing with the AP count |
| \`LN\` | total network antennas | must be stated explicitly in any cellular comparison |
| \`\\tau_c\` | coherence block length in symbols | confused with coherence time \`T_c\` in seconds |
| \`\\tau_p\` | pilot length in symbols | must satisfy \`\\tau_p \\le \\tau_c\` |
| \`\\tau_u, \\tau_d\` | uplink / downlink data symbols | must satisfy \`\\tau_p + \\tau_u + \\tau_d \\le \\tau_c\` |
| \`\\beta_{kl}\` | large-scale fading, UE \`k\` to AP \`l\` | subscript order must not flip between sections |
| \`\\mathbf{R}_{kl}\` | spatial correlation matrix, \`N \\times N\` | must be positive semi-definite and dimensionally consistent with \`N\` |
| \`\\hat{\\mathbf{h}}_{kl}\` | channel estimate | the relation to \`\\mathbf{h}_{kl}\` and the error \`\\tilde{\\mathbf{h}}_{kl}\` must be stated |
| \`\\mathcal{P}_k\` | UEs sharing the pilot of UE \`k\` | whether \`k\` itself is included must be consistent |
| \`\\mathcal{D}_l\` / \`\\mathcal{M}_k\` | UEs served by AP \`l\` / APs serving UE \`k\` | the two are duals and must agree |

**Action.** Scan the manuscript, list every occurrence and dimension declaration of each symbol, and report any dimension mismatch or flipped subscript order.
For the full symbol–quantity–unit table, load the reference \`cellfree-notation\`.

## 2. Mandatory assumption checklist

Each item must have an explicit textual source. If none exists, report \`major\`.

### 2.1 Channel estimation: MMSE or LS
- With MMSE, is the acquisition of \`\\mathbf{R}_{kl}\` explained (assumed known? sample covariance?). Assuming \`\\mathbf{R}_{kl}\` known without comment is a guaranteed reviewer question.
- With LS, is the MSE penalty from discarding prior correlation stated, and is a numerical MMSE-versus-LS gap shown?
- Is the estimation error \`\\tilde{\\mathbf{h}}_{kl}\` independent of \`\\hat{\\mathbf{h}}_{kl}\`? **That orthogonality holds only for MMSE.** Reusing the MMSE independence argument under LS is a \`blocking\` error.

### 2.2 Does the SE bound type match the printed expression
- **UatF (use-and-then-forget).** The numerator contains only \`|\\mathbb{E}\\{\\mathbf{v}_k^H \\mathbf{h}_k\\}|^2\`; the denominator sums \`\\mathbb{E}\\{|\\mathbf{v}_k^H\\mathbf{h}_i|^2\\}\`, subtracts the numerator term, and adds noise.
- **Hardening / deterministic-equivalent bound.** Instantaneous quantities are replaced by their expectations; requires large \`N\` or \`L\`.
- **Centralized instantaneous-CSI bound.** The numerator keeps the instantaneous \`|\\mathbf{v}_k^H \\hat{\\mathbf{h}}_k|^2\` and the expectation sits outside the logarithm.
- **Action.** Match the bound named in the prose against the algebraic structure of the numbered equation. A frequent failure: the text says "we adopt the UatF bound" while equation (12) places \`\\mathbb{E}\\{\\log_2\\}\` outside — that is an instantaneous-CSI bound. Report \`blocking\`.
- **Pre-log factor.** Is the SE multiplied by \`(1-\\tau_p/\\tau_c)\` (or \`\\tau_u/\\tau_c\`)? Consistently? Do the numbers quoted in the abstract and conclusion include it?

### 2.3 Pilot assignment and contamination
- Which assignment scheme: random, greedy, \`\\beta\`-based, K-means, graph colouring? Is pseudocode or an unambiguous description given?
- When \`\\tau_p < K\`, reuse is unavoidable. Does the contamination term appear in the denominator of the estimator?
- What reuse factor do the simulations use, and is it consistent with the stated \`\\tau_p\` and \`K\`?
- A claim of "no pilot contamination" requires both \`\\tau_p \\ge K\` and mutually orthogonal pilots. Check the parameter table.

### 2.4 CPU–AP cooperation level (1–4) and fronthaul cost
Using the Demir–Björnson–Sanguinetti taxonomy:
- **Level 4**, fully centralized: APs forward raw received signals; the CPU performs joint MMSE / P-MMSE.
- **Level 3**, local combining with LSFD: APs forward soft estimates; the CPU applies large-scale fading decoding.
- **Level 2**, local combining with equal-weight averaging, no LSFD.
- **Level 1**, small-cell: single-AP decoding, no cooperation.
**Actions.**
1. Does the declared level match the algorithm? Claiming Level 3 while using instantaneous CSI at the CPU means the scheme is really Level 4.
2. Is fronthaul cost quantified? How many scalars per AP per coherence block? Level 4 scales as \`\\tau_c N\`, Level 3 as \`\\tau_u\` — a factor of \`N\` apart, which must be stated in any comparison.
3. Are fronthaul budgets aligned across compared schemes? Comparing SE at unequal fronthaul is a \`major\` fairness issue.

### 2.5 Combining / precoding versus the complexity analysis
| Scheme | Order per coherence block | CSI needed |
| --- | --- | --- |
| MR | \`O(\\tau_p N)\` per AP per UE | local instantaneous |
| L-MMSE | \`O(N^3 + K N^2)\` per AP | local instantaneous + local statistics |
| P-MMSE / centralized MMSE | \`O(|\\mathcal{D}|^3 N^3)\` | global instantaneous |
| ZF / RZF | \`O(K^3 + K^2 LN)\` | global instantaneous |
**Action.** Compare the printed \`O(\\cdot)\` with the loop nesting in the algorithm block. Typical failure: the algorithm loops \`l = 1..L\` and inverts an \`N \\times N\` matrix inside, so the true order carries \`L N^3\`, while the text prints only \`N^3\`. Report \`major\`.

### 2.6 LSFD weights
- Is LSFD used, and is the closed form of \`\\mathbf{a}_k\` given (typically \`\\mathbf{a}_k = (\\sum_i p_i \\mathbf{F}_{ki} + \\mathbf{\\Lambda}_k)^{-1}\\mathbf{b}_k\`)?
- Which statistics do the weights depend on, how are they obtained at the CPU, and how often are they refreshed? Silence here is a \`minor\` gap.
- Is LSFD applied to the uplink only? If downlink duality is claimed, is the duality argument supplied?

## 3. The two attacks reviewers use most

### 3.1 "Scalable" claims whose complexity actually grows with the number of APs
Scalability (Björnson–Sanguinetti) requires that, as \`K \\to \\infty\`, per-AP estimation complexity, combining complexity, fronthaul rate and the number of power-control variables all stay bounded.
**Actions.**
1. Extract the real loop nesting from Algorithm 1/2.
2. If a network-wide \`l = 1..L\` loop or a \`K\`-dimensional inversion exists while the prose states \`O(|\\mathcal{D}_l|^3)\`, the text contradicts the algorithm.
3. Inverted matrices must be \`|\\mathcal{D}_l|\`- or \`|\\mathcal{M}_k|\`-dimensional, never \`K\`- or \`L\`-dimensional.
4. Power control with \`LK\` centralized variables is not scalable; the paper must say so explicitly.
Report the equation number of the claimed complexity, the algorithm line numbers, and the discrepancy.

### 3.2 Alignment when comparing against cellular massive MIMO or small cells
Every row below must match, or report \`major\`:
- **Total transmit power.** \`L\` APs at \`p\` W each give \`Lp\`; a single BS at \`p\` W is \`L\` times lower. Align the total or label the difference.
- **Total antennas.** \`LN\` versus \`M\`; require \`LN = M\` or state the ratio in the caption.
- **Coverage area and user drop.** Same square area, same wrap-around, same minimum AP–UE distance.
- **Coherence parameters.** Identical \`\\tau_c\` and \`\\tau_p\`.
- **Pathloss and shadowing.** Same model and same shadowing correlation.
- **Noise power.** Same bandwidth and noise figure.
- **CSI quality.** Comparing a genie-aided perfect-CSI curve against an estimated-CSI curve is the most common unfairness; label it "(perfect CSI)" in the legend.

## 4. Output template

\`\`\`
[blocking] Eq. (12) and Section III-A, paragraph 2
  The text claims a UatF bound, but (12) places the expectation outside the logarithm, which is an instantaneous-CSI bound.
  Action: confirm which bound is used and align (12), (15) and the Fig. 4 caption.

[major] Algorithm 1, lines 4-7, versus Eq. (21)
  (21) states O(|D_l|^3), but line 5 inverts an N x N matrix inside a network-wide l = 1..L loop, so the true order carries L N^3.
  Action: correct (21), or restrict the algorithm to D_l.

[minor] Table II
  Cell-free total power is L*p = 100 * 0.2 W = 20 W while the cellular baseline uses 0.2 W, a factor of 100.
  Action: align the totals or state the convention in the table note.
\`\`\`

**Hard rule.** Never invent a number, equation index or figure index that is not in the manuscript. When no source can be found, write "no supporting statement located in the text" rather than guessing.`;

export const SKILL_IEEE_REBUTTAL_ZH = `# IEEE 审稿回复（Rebuttal）

## 0. 工作方式
先把审稿意见拆成**可独立回答的最小单元**（一位审稿人的一段话常含 2–3 个独立问题，必须拆开编号 C1.1、C1.2…），再逐条按下面的四段结构作答。
**不得合并回答**："Comments 2 and 3 are addressed together" 是审稿人最反感的写法之一。

## 1. 单条回复的四段结构

每条严格按以下顺序，缺一不可：

### 第 1 段：复述要点 + 致谢（1–2 句）
逐字引用审稿意见（用斜体或引用块），紧接一句说明你如何理解这条意见。复述能暴露理解偏差，也让编辑不必翻原稿。
- ✅ "**Comment 1.2 (verbatim):** *The authors claim scalability, but Algorithm 1 appears to require a network-wide matrix inversion.*
  We thank the reviewer for this precise observation. We understand the concern as: the complexity stated in (21) may not match the loop structure of Algorithm 1."
- ❌ "Thanks for your valuable comment."（没有复述，没有信息量）

### 第 2 段：明确表态（一句话，必须是下列三者之一）
- **已修改**："We agree and have revised the manuscript accordingly."
- **已澄清**："We believe the original statement is correct, and we have clarified it to remove the ambiguity."
- **恭敬地不同意**："We respectfully disagree on this point, for the reason given below, and we have added a remark so that readers do not face the same question."

不要模糊表态。"We have considered the reviewer's suggestion" 不是表态。

### 第 3 段：具体改了什么、改在哪
必须给出**可定位的坐标**：页码、栏（left/right column）、节号、式号、图号、表号。
- ✅ "We have replaced (21) with the corrected order \`O(|D_l|^3 + |D_l| N^3)\` and rewritten lines 5–7 of Algorithm 1 to restrict the inversion to \`D_l\`. See **Page 7, left column, Eq. (21)** and **Page 8, Algorithm 1** (highlighted in blue)."
- ❌ "We have revised the complexity analysis."（无位置，审稿人要自己找）

### 第 4 段：必要时给新证据
若意见要求补实验/推导，**把关键结果直接放进回复信**，不要只让审稿人去看正文。
- 新增仿真：给一张小表或一两个数值 + 对应的新图号。
- 新增推导：给关键的 2–3 步，完整版指向附录。
- ✅ "The corrected complexity was verified numerically: for \`L=100, N=4, K=40\`, measured runtime per coherence block is 1.8 ms (proposed) versus 46 ms (centralized P-MMSE). This is now **Table III, Page 9**."

## 2. 三种语气模板

### 2.1 完全同意
\`\`\`
Comment R2.1 (verbatim): "<原文>"

We thank the reviewer for pointing this out; the concern is fully justified.
We agree and have revised the manuscript accordingly.
Specifically, we have <具体动作> in Section <X>, Page <p>, <column> column, and updated Eq. (<n>) / Fig. (<n>) accordingly (highlighted in blue).
<若有新数据，给 2-3 行结果>
\`\`\`
语气要点：承认即可，不要过度道歉。"We deeply apologize for this serious mistake" 这类写法会放大问题。一句 "the concern is fully justified" 足够。

### 2.2 部分同意
明确切分：哪部分接受、哪部分不接受，分别给理由。不要含糊地整体接受又什么都不改。
\`\`\`
Comment R1.3 (verbatim): "<原文>"

We thank the reviewer for raising two related points, which we address separately.

(a) On <第一部分>: we agree. We have <动作>, now in Section <X>, Page <p>.

(b) On <第二部分>: we respectfully take a different view. <理由 1–3 句，带依据>.
    To make this explicit for the reader, we have added a short remark after Eq. (<n>), Page <p>.
\`\`\`

### 2.3 恭敬地不同意
三件事必须同时做到：**(i) 先承认意见的合理动机，(ii) 给出客观依据（公式 / 文献 / 数据，不是观点），(iii) 仍然改一点东西**（通常是加一句澄清或一个 remark），让审稿人看到回合有结果。
\`\`\`
Comment R3.2 (verbatim): "<原文>"

We appreciate this comment, which reflects a common and reasonable expectation that <动机>.
We respectfully disagree, for the following reason. <依据：例如 "Under the UatF bound, the expectation in (9) is taken before the logarithm, so the hardening argument of [21, Sec. 4.2] applies and the term the reviewer refers to vanishes."> 
We recognize that our original wording did not make this explicit, and we have added a clarifying sentence after Eq. (9), Page <p>, and a pointer to [21].
\`\`\`
语气红线：
- ❌ "The reviewer seems to have misunderstood our model."（指责审稿人）
- ❌ "As clearly stated in the paper, ..."（暗示审稿人没读）
- ✅ "Our original wording may have been ambiguous on this point."（把责任放在表述上）

## 3. 禁止事项

| 禁止 | 为什么 | 替代写法 |
| --- | --- | --- |
| 回避问题、答非所问 | 二审时审稿人会原样再问一遍，且语气会变 | 即使暂时做不到，也要正面说明做不到的原因 |
| 笼统说"已修改"不给位置 | 审稿人要在 10 页里找 | 永远带页码 + 栏 + 节/式/图号 |
| 与审稿人争辩的语气 | 直接触发 reject | 见 2.3 的三件事 |
| 过度道歉 | 把小问题放大成能力问题 | 一句承认，立刻转到动作 |
| 承诺未实际完成的修改 | 二审对不上就是学术诚信问题 | 只写已经在修订稿里的内容 |
| 回复信中的编号与修订稿不一致 | 编辑会要求重交 | 改完稿再写回复信，最后统一核对一遍编号 |
| 一次回复里出现新的未解释符号 | 增加审稿人负担 | 回复信自包含，符号就地定义 |

## 4. 交叉引用修改稿位置的标准写法

固定句式（任选其一，全篇统一）：
- "See **Section IV-C, Page 8, right column** (highlighted in blue)."
- "The revised paragraph now reads: *\\"<改后英文原文>\\"* (**Page 8, right column**)."
- "A new benchmark has been added as the dashed curve in **Fig. 7, Page 10**."
- "The derivation is given in the new **Appendix B, Page 13**."

要点：
1. 高亮色全文只用一种（通常蓝色），并在回复信开头声明一次："All changes are highlighted in blue in the revised manuscript."
2. 页码按**修订稿**编号，不是原稿。改完稿后统一核对。
3. 若同一处修改回答了多位审稿人，在每一位的回复下都写一遍位置，并加一句 "This also addresses Comment R1.4."

## 5. 回复信的整体骨架

\`\`\`
Dear Editor and Reviewers,

We thank the Editor and the three reviewers for the careful reading and the constructive comments.
We have revised the manuscript accordingly; all changes are highlighted in blue.
The main changes are: (i) <一句话>, (ii) <一句话>, (iii) <一句话>.

--- Reviewer 1 ---
Comment R1.1 (verbatim): ...
<四段结构>

Comment R1.2 (verbatim): ...
<四段结构>

--- Reviewer 2 ---
...
\`\`\`

开头的 3 条主要修改要和 Contributions 一样具体，不要写 "improved the presentation"。

## 6. 交付前自检
- [ ] 每条意见都被拆成最小单元并单独编号
- [ ] 每条都有明确表态（已修改 / 已澄清 / 不同意）
- [ ] 每条都给了页码 + 栏 + 节/式/图号
- [ ] 所有承诺的修改都真的在修订稿里
- [ ] 回复信中的式号、图号、表号与修订稿完全一致
- [ ] 没有指责性语句，没有过度道歉
- [ ] 新增的数值全部来自真实跑过的仿真`;

export const SKILL_IEEE_REBUTTAL_EN = `# IEEE Reviewer Response (Rebuttal)

## 0. How to work
First split the review into the **smallest independently answerable units**. One reviewer paragraph often hides two or three distinct questions; number them C1.1, C1.2 and answer each separately.
**Never merge answers.** "Comments 2 and 3 are addressed together" is one of the fastest ways to irritate a reviewer.

## 1. The four-part structure of a single response

Follow this order every time; no part is optional.

### Part 1 — restate the point, then thank (1-2 sentences)
Quote the comment verbatim (italics or a quote block) and add one sentence stating how you understand it. Restating exposes misreadings early and spares the editor a trip back to the review.
- Good: "**Comment 1.2 (verbatim):** *The authors claim scalability, but Algorithm 1 appears to require a network-wide matrix inversion.*
  We thank the reviewer for this precise observation. We understand the concern as follows: the complexity stated in (21) may not match the loop structure of Algorithm 1."
- Bad: "Thanks for your valuable comment." (no restatement, no information)

### Part 2 — take a clear position (one sentence, one of exactly three)
- **Revised:** "We agree and have revised the manuscript accordingly."
- **Clarified:** "We believe the original statement is correct, and we have clarified it to remove the ambiguity."
- **Respectfully disagree:** "We respectfully disagree on this point for the reason given below, and we have added a remark so that readers do not face the same question."

Vagueness is not a position. "We have considered the reviewer's suggestion" says nothing.

### Part 3 — state exactly what changed and where
Always give locatable coordinates: page, column, section, equation, figure, table.
- Good: "We have replaced (21) with the corrected order \`O(|D_l|^3 + |D_l| N^3)\` and rewritten lines 5-7 of Algorithm 1 so that the inversion is restricted to \`D_l\`. See **Page 7, left column, Eq. (21)** and **Page 8, Algorithm 1** (highlighted in blue)."
- Bad: "We have revised the complexity analysis."

### Part 4 — supply new evidence when it is requested
If the comment asks for a new experiment or derivation, put the key result **inside the response letter**. Do not send the reviewer hunting through the manuscript.
- New simulation: a compact table or one or two numbers, plus the new figure number.
- New derivation: the two or three decisive steps, with the full version pointed to in an appendix.
- Good: "The corrected complexity was verified numerically: for \`L=100, N=4, K=40\`, the measured runtime per coherence block is 1.8 ms for the proposed scheme versus 46 ms for centralized P-MMSE. This is now **Table III, Page 9**."

## 2. Three tone templates

### 2.1 Full agreement
\`\`\`
Comment R2.1 (verbatim): "<text>"

We thank the reviewer for pointing this out; the concern is fully justified.
We agree and have revised the manuscript accordingly.
Specifically, we have <action> in Section <X>, Page <p>, <left/right> column, and updated Eq. (<n>) / Fig. (<n>) accordingly (highlighted in blue).
<two or three lines of new data, if any>
\`\`\`
Tone: acknowledge once and move on. "We deeply apologize for this serious mistake" magnifies the problem. "The concern is fully justified" is enough.

### 2.2 Partial agreement
Separate the parts explicitly, accept one and decline the other with reasons. Do not accept the whole comment verbally and then change nothing.
\`\`\`
Comment R1.3 (verbatim): "<text>"

We thank the reviewer for raising two related points, which we address separately.

(a) On <first part>: we agree. We have <action>, now in Section <X>, Page <p>.

(b) On <second part>: we respectfully take a different view. <one to three sentences of evidence>.
    To make this explicit for the reader, we have added a short remark after Eq. (<n>), Page <p>.
\`\`\`

### 2.3 Respectful disagreement
Three things must happen together: **(i) acknowledge the legitimate motivation behind the comment, (ii) give objective evidence — an equation, a reference or data, not an opinion, and (iii) still change something**, usually a clarifying sentence or a remark, so the exchange produces a visible result.
\`\`\`
Comment R3.2 (verbatim): "<text>"

We appreciate this comment, which reflects a reasonable expectation that <motivation>.
We respectfully disagree, for the following reason. <evidence, e.g. "Under the UatF bound, the expectation in (9) is taken before the logarithm, so the hardening argument of [21, Sec. 4.2] applies and the term in question vanishes.">
We recognize that our original wording did not make this explicit, and we have added a clarifying sentence after Eq. (9), Page <p>, together with a pointer to [21].
\`\`\`
Tone limits:
- Never: "The reviewer seems to have misunderstood our model." (blames the reviewer)
- Never: "As clearly stated in the paper, ..." (implies the reviewer did not read)
- Instead: "Our original wording may have been ambiguous on this point."

## 3. Prohibited

| Prohibited | Why | Instead |
| --- | --- | --- |
| Evading the question | It returns verbatim in round two, with a harder tone | Even when you cannot do it, say why, directly |
| "We have revised it" with no location | The reviewer has to search ten pages | Always page + column + section/equation/figure |
| An argumentative tone | The fastest route to rejection | Use the three steps in 2.3 |
| Excessive apology | Turns a small fix into a competence question | One acknowledgement, then the action |
| Promising edits you did not make | A integrity problem once round two checks | Write the letter only from what is in the revision |
| Numbering that disagrees with the revision | The editor will send it back | Finish the manuscript first, then number-check the letter |
| Introducing undefined symbols in the letter | Extra work for the reviewer | Keep the letter self-contained |

## 4. Standard phrasing for pointing into the revision

Pick one pattern and use it throughout:
- "See **Section IV-C, Page 8, right column** (highlighted in blue)."
- "The revised paragraph now reads: *\\"<revised English text>\\"* (**Page 8, right column**)."
- "A new benchmark has been added as the dashed curve in **Fig. 7, Page 10**."
- "The derivation is given in the new **Appendix B, Page 13**."

Rules:
1. Use exactly one highlight colour (blue by convention) and declare it once at the top: "All changes are highlighted in blue in the revised manuscript."
2. Page numbers refer to the **revised** manuscript. Re-check them after the final compile.
3. When one edit answers several reviewers, repeat the location under each and add "This also addresses Comment R1.4."

## 5. Skeleton of the complete letter

\`\`\`
Dear Editor and Reviewers,

We thank the Editor and the three reviewers for the careful reading and the constructive comments.
We have revised the manuscript accordingly; all changes are highlighted in blue.
The main changes are: (i) <one line>, (ii) <one line>, (iii) <one line>.

--- Reviewer 1 ---
Comment R1.1 (verbatim): ...
<four-part structure>

Comment R1.2 (verbatim): ...
<four-part structure>

--- Reviewer 2 ---
...
\`\`\`

Make those three opening items as concrete as a contribution list. "Improved the presentation" is not one of them.

## 6. Pre-delivery checklist
- [ ] Every comment is split into minimal units and numbered
- [ ] Every unit carries an explicit position: revised / clarified / disagree
- [ ] Every unit gives page + column + section/equation/figure
- [ ] Every promised edit is genuinely in the revision
- [ ] Equation, figure and table numbers in the letter match the revision exactly
- [ ] No blaming language and no excessive apology
- [ ] Every new number comes from a simulation that was actually run`;

export const SKILL_LATEX_TWOCOLUMN_ZH = `# LaTeX 公式与 IEEE 双栏排版

## 0. 判定标准（唯一标准）
排版是否合格，不看肉眼，看编译日志：
**编译后 \`.log\` 中与正文相关的 \`Overfull \\hbox\` 必须为 0 条。**

检查命令：
\`\`\`
pdflatex -interaction=nonstopmode main.tex
grep -n "Overfull \\\\hbox" main.log
\`\`\`
（Windows PowerShell：\`Select-String -Path main.log -Pattern 'Overfull \\\\hbox'\`）

说明：
- \`Underfull \\hbox\` 通常只是行距松，优先级低，可暂不处理。
- \`Overfull \\vbox\` 是竖向溢出，多与浮动体过大有关，另行处理。
- IEEEtran 单栏净宽约 \`3.5 in\`（88.9 mm）。超过这个宽度的盒子一定会溢出到栏外。
- 报告问题时必须附上 log 原文行，例如 \`Overfull \\hbox (12.3pt too wide) in paragraph at lines 214--216\`，并指出 12.3pt 是需要压缩的量。

## 1. 超宽公式在双栏里怎么处理

### 1.1 首选：\`IEEEeqnarray\` 多行对齐
\`IEEEeqnarray\` 是 IEEEtran 推荐的多行环境，列格式用 \`{rCl}\`（右对齐 / 居中关系符 / 左对齐）。

\`\`\`latex
\\begin{IEEEeqnarray}{rCl}
  \\mathrm{SINR}_k & = & \\frac{p_k \\left| \\mathbb{E}\\{\\mathbf{v}_k^H \\mathbf{h}_k\\} \\right|^2}
    {\\sum_{i=1}^{K} p_i \\mathbb{E}\\{|\\mathbf{v}_k^H \\mathbf{h}_i|^2\\}
     - p_k \\left| \\mathbb{E}\\{\\mathbf{v}_k^H \\mathbf{h}_k\\} \\right|^2 } \\nonumber \\\\
  & & \\>\\> +\\> \\sigma^2 \\mathbb{E}\\{\\|\\mathbf{v}_k\\|^2\\}.
  \\label{eq:sinr}
\\end{IEEEeqnarray}
\`\`\`
要点：
- **在运算符之前断行**，不要在运算符之后断。续行开头重复该运算符（\`+\`、\`-\`、\`\\le\`），读者才看得出关系。
- 中间行用 \`\\nonumber\`，只有最后一行带 \`\\label\`，这样全式只有一个编号。
- 续行缩进用 \`\\>\`（IEEEeqnarray 的四分之一 quad），不要用 \`\\quad\` 硬顶。
- 左边表达式本身就超宽时，用 \`\\IEEEeqnarraymulticol{3}{l}{...}\` 占满一整行，下一行再写 \`& = &\`。

### 1.2 实在断不开：跨栏 \`figure*\` / \`table*\`
整式无法在 88.9 mm 内断行（典型是大型分块矩阵、长级联信道展开）时，放进跨栏浮动体：

\`\`\`latex
\\begin{figure*}[!t]
\\normalsize
\\setcounter{equation}{12}
\\begin{equation}
  \\label{eq:big}
  \\mathbf{\\Psi}_{kl} = \\dots
\\end{equation}
\\hrulefill
\\vspace*{4pt}
\\end{figure*}
\`\`\`
要点：
- 位置只用 \`[!t]\` 或 \`[!b]\`，IEEE 不接受跨栏浮动体出现在页面中部。
- 必须手动 \`\\setcounter{equation}{N}\` 保证编号与正文顺序一致（跨栏浮动体会被提前排版）。
- 式子下方加 \`\\hrulefill\` 分隔线，这是 IEEE 的惯例。
- 正文里要有 "as shown in \\eqref{eq:big} at the top of this page" 之类的指引。
- 跨栏表格同理用 \`table*\`。

### 1.3 为什么不该用 \`\\resizebox\`
\`\\resizebox{\\columnwidth}{!}{$...$}\` 看起来一行解决问题，但：
1. **字号与正文不一致**。缩放是几何缩放，公式里的 10 pt 字被压成 7–8 pt，和周围正文并排时明显偏小，IEEE 生产编辑会退回。
2. **缩放比例随内容变化**。相邻两个公式缩放比不同，同一个符号 \`\\mathbf{h}_k\` 在 (12) 和 (13) 里大小不一样，读者会以为是不同的量。
3. **数学语义丢失**。\`\\resizebox\` 把公式变成一个图形盒子，断行、断页、PDF 文本检索、无障碍阅读全部失效。
4. **线宽也被缩放**。分数线、根号、矩阵括号会变细，印刷后可能看不清。

同理禁止：\`\\scalebox\`、\`\\includegraphics\` 包公式截图、把公式做成图片插入。
正确做法永远是：拆成多行（1.1）→ 引入中间符号简化（定义 \`\\mathbf{\\Omega}_k \\triangleq \\dots\` 再代入）→ 跨栏浮动体（1.2）。

## 2. 符号规范

### 2.1 向量与矩阵的粗体
- IEEEtran 环境下，**全文只选一种**：\`\\mathbf{}\`（直立粗体，IEEE 惯例）或 \`\\bm{}\`（随数学字体的粗斜体，需 \`\\usepackage{bm}\`）。
- \`\\mathbf{h}\` 得到直立粗体 h；\`\\bm{h}\` 得到粗斜体 *h*。两者在同一篇里混用是最常见的符号不一致问题。
- 希腊字母**不能**用 \`\\mathbf\`（\`\\mathbf{\\beta}\` 不起作用，仍是细体），必须用 \`\\bm{\\beta}\` 或 \`\\boldsymbol{\\beta}\`。
  - ❌ \`\\mathbf{\\Phi}\` （大写希腊在 \`\\mathbf\` 下只是直立，不变粗）
  - ✅ \`\\bm{\\Phi}\`
- 推荐做法：在导言区定义语义宏，全文只用宏，改风格时一处生效。
  \`\`\`latex
  \\newcommand{\\vect}[1]{\\mathbf{#1}}
  \\newcommand{\\mat}[1]{\\mathbf{#1}}
  \\newcommand{\\gvect}[1]{\\bm{#1}}
  \`\`\`

### 2.2 转置与共轭转置
- 转置：\`^{\\mathsf{T}}\` 或 \`^{T}\`；共轭转置（Hermitian）：\`^{\\mathsf{H}}\` 或 \`^{H}\`。
- **T 和 H 应该是正体**，它们是算子标记不是变量。\`^{\\mathsf{T}}\` 最规范；若用 \`^T\` 则全文统一，不要一处 \`^T\` 一处 \`^{\\mathsf{T}}\`。
- 共轭（不转置）用 \`^{*}\`。注意 \`\\mathbf{h}^*\` 与 \`\\mathbf{h}^H\` 含义不同，复数向量里不能混。
- 建议宏：\`\\newcommand{\\herm}{^{\\mathsf{H}}}\`、\`\\newcommand{\\tran}{^{\\mathsf{T}}}\`。

### 2.3 正体 / 斜体规则
| 应为正体（\`\\mathrm\` 或 \`\\operatorname\`） | 应为斜体（默认数学模式） |
| --- | --- |
| 函数名：\`\\log\`, \`\\exp\`, \`\\min\`, \`\\max\`, \`\\tr\`, \`\\rank\`, \`\\diag\`, \`\\vec\` | 变量：\`k, l, N, p_k\` |
| 缩写下标：\`P_{\\mathrm{tx}}\`, \`\\gamma_{\\mathrm{th}}\`, \`R_{\\mathrm{sum}}\` | 指标下标：\`h_k\`, \`\\beta_{kl}\` |
| 单位：\`\\mathrm{dBm}\`, \`\\mathrm{Hz}\` | — |
| 常数：\`\\mathrm{e}\`, \`\\mathrm{j}\`（虚数单位） | — |
- 自定义算子用 \`\\DeclareMathOperator\`，它会自动处理前后间距：
  \`\`\`latex
  \\DeclareMathOperator{\\tr}{tr}
  \\DeclareMathOperator*{\\argmax}{arg\\,max}   % * 让下标排在正下方
  \`\`\`
  - ❌ \`tr(\\mathbf{R})\` → 排成斜体 *t·r*，且间距错
  - ❌ \`\\mathrm{tr}(\\mathbf{R})\` → 正体对了，但前面缺少算子间距
  - ✅ \`\\tr(\\mathbf{R})\`（经 \`\\DeclareMathOperator\` 定义）

## 3. 常见错误清单

| 错误 | 后果 | 正确 |
| --- | --- | --- |
| 用 \`*\` 表示乘法：\`a * b\` | 排成 \`a∗b\`，数学上是卷积/共轭记号 | \`a \\times b\` 或 \`ab\` 或 \`a \\cdot b\` |
| 手写斜体：\`$SNR$\` | 排成 \`S·N·R\` 四个变量相乘，字距错 | \`\\mathrm{SNR}\` 或正文里直接写 SNR |
| 行内公式撑高行距：\`$\\frac{a}{b}$\` | 该行被顶高，段落出现白条 | 行内用 \`$a/b$\`；或 \`\\tfrac\`；大分式移到显示公式 |
| 行内用 \`\\sum_{i=1}^{K}\` | 上下限撑高行 | 行内写 \`$\\sum_{i=1}^{K}$\` 会自动变 \`\\textstyle\`，但若手动加 \`\\limits\` 就会撑高，不要加 |
| 单位与数字之间无空格：\`23dBm\` | 排版不合 SI 规范 | \`23\\,\\mathrm{dBm}\`（\`\\,\` 是细空格） |
| 用 \`<\` \`>\` 表示角括号 | 得到小于号 | \`\\langle \\cdot \\rangle\` |
| 用 \`||x||\` 表示范数 | 两个竖线间距错 | \`\\|\\mathbf{x}\\|\` 或 \`\\lVert \\mathbf{x} \\rVert\` |
| 括号不随内容缩放 | 大分式外面是小括号 | \`\\left( ... \\right)\` |
| 省略号用 \`...\` | 基线位置错 | 行内 \`\\dots\`，乘积间 \`\\cdots\`，矩阵列 \`\\vdots\`、\`\\ddots\` |
| 表格用 \`\\hline\` 画满格线 | IEEE 风格是三线表 | \`booktabs\` 的 \`\\toprule \\midrule \\bottomrule\` |

## 4. 排版问题的处理顺序

遇到 \`Overfull \\hbox\` 时按此顺序尝试，不要跳步：
1. **能否断行**：按 1.1 用 \`IEEEeqnarray\` 在运算符前断开。
2. **能否简化符号**：定义中间量 \`\\mathbf{\\Omega}_k \\triangleq \\sum_{l} \\mathbf{R}_{kl}\` 后代入，式子立刻变短，可读性也更好。
3. **是否非公式原因**：长 URL、长英文复合词、\`\\texttt{}\` 里的长路径同样会溢出；用 \`\\url{}\`（\`url\` 宏包）或 \`\\-\` 手动断字。
4. **是否表格太宽**：先缩小列间距 \`\\setlength{\\tabcolsep}{3pt}\`、用 \`\\small\`，再考虑 \`table*\`。表格允许用 \`\\small\`，公式不允许。
5. **最后才考虑** \`table*\` / \`figure*\` 跨栏。
6. **永远不要** 用 \`\\resizebox\` 解决公式溢出。

需要更多可直接套用的排版配方（长算法块、多子图、宽表格、附录长推导）时，加载参考资料 \`latex-recipes\`。`;

export const SKILL_LATEX_TWOCOLUMN_EN = `# LaTeX Equations and IEEE Two-Column Typesetting

## 0. The acceptance criterion
Typesetting quality is judged from the compile log, not by eye:
**the \`.log\` must contain zero \`Overfull \\hbox\` warnings for body text.**

Check with:
\`\`\`
pdflatex -interaction=nonstopmode main.tex
grep -n "Overfull \\\\hbox" main.log
\`\`\`
(PowerShell: \`Select-String -Path main.log -Pattern 'Overfull \\\\hbox'\`)

Notes:
- \`Underfull \\hbox\` usually means loose spacing only; lower priority.
- \`Overfull \\vbox\` is vertical overflow, normally caused by an oversized float; handle separately.
- An IEEEtran column is about \`3.5 in\` (88.9 mm) wide. Any box wider than that will spill past the column rule.
- When reporting, quote the log line, e.g. \`Overfull \\hbox (12.3pt too wide) in paragraph at lines 214--216\`, and say that 12.3 pt is the amount to recover.

## 1. Handling over-wide equations

### 1.1 First choice: \`IEEEeqnarray\` with explicit alignment
\`IEEEeqnarray\` is the IEEEtran-recommended multi-line environment; the column spec \`{rCl}\` means right-aligned, centred relation, left-aligned.

\`\`\`latex
\\begin{IEEEeqnarray}{rCl}
  \\mathrm{SINR}_k & = & \\frac{p_k \\left| \\mathbb{E}\\{\\mathbf{v}_k^H \\mathbf{h}_k\\} \\right|^2}
    {\\sum_{i=1}^{K} p_i \\mathbb{E}\\{|\\mathbf{v}_k^H \\mathbf{h}_i|^2\\}
     - p_k \\left| \\mathbb{E}\\{\\mathbf{v}_k^H \\mathbf{h}_k\\} \\right|^2 } \\nonumber \\\\
  & & \\>\\> +\\> \\sigma^2 \\mathbb{E}\\{\\|\\mathbf{v}_k\\|^2\\}.
  \\label{eq:sinr}
\\end{IEEEeqnarray}
\`\`\`
Rules:
- **Break before an operator, never after**, and repeat the operator (\`+\`, \`-\`, \`\\le\`) at the start of the continuation line so the relation stays visible.
- Mark intermediate lines \`\\nonumber\`; put \`\\label\` on the last line only, so the whole display carries one number.
- Indent continuations with \`\\>\` (IEEEeqnarray's quarter-quad), not a hard \`\\quad\`.
- When the left-hand side alone is too wide, wrap it in \`\\IEEEeqnarraymulticol{3}{l}{...}\` on its own line and start the next line with \`& = &\`.

### 1.2 When it genuinely cannot break: span both columns with \`figure*\` / \`table*\`
For a display that cannot fit 88.9 mm — typically a large block matrix or a long cascaded-channel expansion — use a spanning float:

\`\`\`latex
\\begin{figure*}[!t]
\\normalsize
\\setcounter{equation}{12}
\\begin{equation}
  \\label{eq:big}
  \\mathbf{\\Psi}_{kl} = \\dots
\\end{equation}
\\hrulefill
\\vspace*{4pt}
\\end{figure*}
\`\`\`
Rules:
- Use only \`[!t]\` or \`[!b]\`; IEEE does not accept a spanning float in the middle of a page.
- Reset the counter manually with \`\\setcounter{equation}{N}\`, because the float is typeset ahead of its textual position and would otherwise take the wrong number.
- Add \`\\hrulefill\` below the display; this is the IEEE convention.
- Point to it from the body: "as shown in \\eqref{eq:big} at the top of this page".
- Wide tables use \`table*\` the same way.

### 1.3 Why \`\\resizebox\` is the wrong answer
\`\\resizebox{\\columnwidth}{!}{$...$}\` looks like a one-line fix, but:
1. **The font size no longer matches the body.** Scaling is geometric, so a 10 pt glyph becomes 7-8 pt and is visibly smaller than the surrounding text. IEEE production editors send this back.
2. **The scale factor varies with content.** Two adjacent displays get different factors, so the same symbol \`\\mathbf{h}_k\` appears at two sizes in (12) and (13) and reads as two different quantities.
3. **Mathematical semantics are lost.** The display becomes a graphics box: no line breaking, no page breaking, no PDF text search, no accessibility.
4. **Rule thickness is scaled too.** Fraction bars, radicals and matrix delimiters thin out and may not survive printing.

The same applies to \`\\scalebox\`, to screenshots of equations, and to any \`\\includegraphics\` of math.
The correct order is always: break into lines (1.1) → introduce intermediate symbols (define \`\\mathbf{\\Omega}_k \\triangleq \\dots\` and substitute) → spanning float (1.2).

## 2. Notation conventions

### 2.1 Bold for vectors and matrices
- Choose **one convention for the whole paper**: \`\\mathbf{}\` (upright bold, the IEEE habit) or \`\\bm{}\` (bold italic following the math font, requires \`\\usepackage{bm}\`).
- \`\\mathbf{h}\` gives upright bold h; \`\\bm{h}\` gives bold italic *h*. Mixing them in one manuscript is the most common notation inconsistency.
- Greek letters **cannot** use \`\\mathbf\`: \`\\mathbf{\\beta}\` silently does nothing. Use \`\\bm{\\beta}\` or \`\\boldsymbol{\\beta}\`.
  - Wrong: \`\\mathbf{\\Phi}\` (an uppercase Greek stays upright but not bold)
  - Right: \`\\bm{\\Phi}\`
- Preferred practice: define semantic macros in the preamble and use only those, so a style change is a one-line edit.
  \`\`\`latex
  \\newcommand{\\vect}[1]{\\mathbf{#1}}
  \\newcommand{\\mat}[1]{\\mathbf{#1}}
  \\newcommand{\\gvect}[1]{\\bm{#1}}
  \`\`\`

### 2.2 Transpose and Hermitian transpose
- Transpose: \`^{\\mathsf{T}}\` or \`^{T}\`. Hermitian: \`^{\\mathsf{H}}\` or \`^{H}\`.
- **T and H should be upright**; they are operator marks, not variables. \`^{\\mathsf{T}}\` is the cleanest. If you use plain \`^T\`, use it everywhere — never mix \`^T\` and \`^{\\mathsf{T}}\`.
- Plain conjugate is \`^{*}\`. \`\\mathbf{h}^*\` and \`\\mathbf{h}^H\` are different operations on complex vectors and must not be interchanged.
- Suggested macros: \`\\newcommand{\\herm}{^{\\mathsf{H}}}\`, \`\\newcommand{\\tran}{^{\\mathsf{T}}}\`.

### 2.3 Upright versus italic
| Upright (\`\\mathrm\` or \`\\operatorname\`) | Italic (default math mode) |
| --- | --- |
| Function names: \`\\log\`, \`\\exp\`, \`\\min\`, \`\\max\`, \`\\tr\`, \`\\rank\`, \`\\diag\` | Variables: \`k, l, N, p_k\` |
| Word-like subscripts: \`P_{\\mathrm{tx}}\`, \`\\gamma_{\\mathrm{th}}\`, \`R_{\\mathrm{sum}}\` | Index subscripts: \`h_k\`, \`\\beta_{kl}\` |
| Units: \`\\mathrm{dBm}\`, \`\\mathrm{Hz}\` | — |
| Constants: \`\\mathrm{e}\`, \`\\mathrm{j}\` | — |
- Declare custom operators so spacing is handled for you:
  \`\`\`latex
  \\DeclareMathOperator{\\tr}{tr}
  \\DeclareMathOperator*{\\argmax}{arg\\,max}   % * puts limits underneath
  \`\`\`
  - Wrong: \`tr(\\mathbf{R})\` typesets as italic *t·r* with wrong spacing.
  - Wrong: \`\\mathrm{tr}(\\mathbf{R})\` is upright but lacks the operator space before it.
  - Right: \`\\tr(\\mathbf{R})\` after \`\\DeclareMathOperator\`.

## 3. Frequent mistakes

| Mistake | Consequence | Correct |
| --- | --- | --- |
| \`*\` for multiplication: \`a * b\` | Sets as \`a∗b\`, which means convolution or conjugation | \`a \\times b\`, \`ab\`, or \`a \\cdot b\` |
| Hand-italicised acronyms: \`$SNR$\` | Sets as four multiplied variables with wrong kerning | \`\\mathrm{SNR}\`, or plain SNR in text |
| Inline fractions: \`$\\frac{a}{b}$\` | Inflates the line and leaves white bands in the paragraph | Use \`$a/b$\`, or \`\\tfrac\`, or move it to a display |
| \`\\limits\` on an inline sum | Inflates the line | Leave inline sums in \`\\textstyle\`; do not force \`\\limits\` |
| No space before a unit: \`23dBm\` | Violates SI typesetting | \`23\\,\\mathrm{dBm}\` (\`\\,\` is a thin space) |
| \`<\` and \`>\` as angle brackets | Produces relational signs | \`\\langle \\cdot \\rangle\` |
| \`||x||\` for a norm | Wrong spacing between the bars | \`\\|\\mathbf{x}\\|\` or \`\\lVert \\mathbf{x} \\rVert\` |
| Fixed-size parentheses around a tall fraction | Visually broken | \`\\left( ... \\right)\` |
| \`...\` for ellipsis | Wrong baseline | \`\\dots\` inline, \`\\cdots\` between operators, \`\\vdots\` / \`\\ddots\` in matrices |
| \`\\hline\` grids in tables | Not IEEE style | \`booktabs\`: \`\\toprule\`, \`\\midrule\`, \`\\bottomrule\` |

## 4. Order of remedies

When an \`Overfull \\hbox\` appears, work through these in order:
1. **Can it break?** Use \`IEEEeqnarray\` and break before an operator (1.1).
2. **Can the notation be compressed?** Define an intermediate quantity such as \`\\mathbf{\\Omega}_k \\triangleq \\sum_{l} \\mathbf{R}_{kl}\` and substitute. The display shrinks and reads better.
3. **Is it not an equation at all?** Long URLs, long compounds and long paths inside \`\\texttt{}\` overflow the same way. Use \`\\url{}\` or insert \`\\-\` hyphenation points.
4. **Is it a table?** Reduce \`\\tabcolsep\`, apply \`\\small\`, then consider \`table*\`. Tables may use \`\\small\`; equations may not.
5. **Only then** move to a spanning \`table*\` / \`figure*\`.
6. **Never** reach for \`\\resizebox\`.

For more ready-made recipes (long algorithm blocks, multi-panel figures, wide tables, long appendix derivations), load the reference \`latex-recipes\`.`;

export const SKILL_SIMULATION_ANALYSIS_ZH = `# 仿真结果与图表分析撰写

## 0. 铁律
**每一句话都必须绑定一个 Fig./Table 编号，或一个来自图表的具体数值。** 做不到就删掉这句话。
违反这条的句子是本技能要消灭的主要对象：
- ❌ "The proposed scheme shows excellent performance."（没有图号、没有数值）
- ✅ "In Fig. 5, the proposed scheme attains 4.1 bps/Hz at 10 dBm, versus 3.3 bps/Hz for equal power allocation."

## 1. 每段四步结构

一个图对应一段（复杂的图可两段）。四步顺序固定，不能跳步：

### 步骤 1 — 现象描述（1 句）
说明这张图画的是什么对什么，不解释。
- ✅ "Fig. 6 plots the average downlink SE versus the number of APs \`L\` for \`K = 40\` UEs and \`N = 4\` antennas per AP."
- ❌ "Fig. 6 shows the superiority of the proposed scheme."（这是结论不是描述，而且没说坐标轴）

### 步骤 2 — 量化对比（1–3 句，必须带数值和图号）
给**具体读数**：在哪个横坐标点、各方案的纵坐标值、绝对差与相对增益。
- ✅ "At \`L = 100\`, the proposed LSFD scheme reaches 5.6 bps/Hz while equal-weight combining reaches 4.2 bps/Hz, a gain of 33%. The gap narrows to 11% at \`L = 20\`."
- ❌ "The proposed scheme is significantly better than the benchmark."
- 百分比必须写清基准：\`33%\` 是相对谁算的？写成 "a 33% gain over equal-weight combining"。
- 若图里读不出精确值，写区间："between 5.5 and 5.7 bps/Hz"，不要编造 "5.63"。

### 步骤 3 — 机理解释（1–3 句，这是审稿人最看重的部分）
解释**为什么**曲线是这个形状。合格的解释要指回系统模型里的具体项。

常见形状及其标准解释方向：
| 现象 | 要解释的物理/数学原因 | 指回哪里 |
| --- | --- | --- |
| 高 SNR 趋于饱和（平层） | 干扰受限：SINR 分母中的干扰项与分子同比例增长，噪声项 \`\\sigma^2\` 变得可忽略 | SINR 表达式的式号 |
| 随 \`L\` 增长但边际递减 | 宏分集增益随 \`L\` 对数增长，而导频污染项随 \`L\` 线性累加 | 信道估计式 + 预对数因子 |
| 存在最优点（先升后降） | 两个相反作用：增大 \`\\tau_p\` 改善估计质量但减少数据符号 \`(1-\\tau_p/\\tau_c)\` | 预对数因子的式号 |
| 曲线交叉 | 两种机制主导区间不同，交叉点是机制切换点 | 指出交叉点横坐标与切换原因 |
| 算法在 \~8 次迭代收敛 | 目标函数单调非降 + 上有界 | 收敛性命题/引理编号 |
| 大 \`K\` 时性能急剧下降 | \`\\tau_p < K\` 导致导频复用，污染项进入估计误差 | 导频分配方案 |

- ✅ "This saturation arises because, as \`p\` grows, both the desired term and the inter-user interference term in \\eqref{eq:sinr} scale with \`p\`, so the SINR converges to an interference-limited ceiling independent of \`\\sigma^2\`."
- ❌ "This is because the proposed scheme is more efficient."（空话，没有指向任何机制）
- ❌ "The gain comes from the better algorithm design."（没有机制）

### 步骤 4 — 适用范围与过渡（1 句）
划定这个结论成立的参数范围，并引出下一张图。
- ✅ "This advantage holds for \`L \\ge 40\`; the small-\`L\` regime is examined separately in Fig. 7."
- ✅ "Having established the SE gain, we next quantify its fronthaul cost in Fig. 8."

## 2. 禁止事项

| 禁止 | 例子 | 为什么 |
| --- | --- | --- |
| 无依据的因果归因 | "The gain is due to the deep learning module."（图里没有消融实验） | 归因必须有消融或理论支撑，否则改写为相关性描述 |
| 把趋势说成定论 | "The SE always increases with \`N\`."（只测到 \`N=8\`） | 改为 "over the simulated range \`N \\le 8\`" |
| 编造没跑过的数值 | 图里只有 0/5/10/15 dBm 四个点，正文写 "at 12 dBm the SE is 4.4" | 只引用实际绘制的点 |
| 用形容词代替数字 | "a dramatic improvement" | 换成具体百分比或绝对值 |
| 重复图注内容 | 正文把 caption 抄一遍 | 正文要给 caption 没有的解释 |
| 外推到未测区间 | "This trend will continue for \`L > 500\`." | 删掉，或明确写成猜想并说明依据 |
| 混淆相关与因果 | "Because the curve rises, the algorithm converges." | 两件事无逻辑关系 |

## 3. 参数表要求

仿真节开头必须有可复现的参数表（\`Table I\`），至少包含：
- 网络几何：区域大小、AP 数 \`L\`、UE 数 \`K\`、每 AP 天线数 \`N\`、是否 wrap-around、最小 AP–UE 距离
- 信道：路损模型（给出名称与参数，如 3GPP UMi 或 Hata-COST231）、阴影标准差与相关距离、是否空间相关及相关模型
- 相干块：\`\\tau_c\`、\`\\tau_p\`、\`\\tau_u\`、\`\\tau_d\`
- 功率：每 AP 或每 UE 发射功率、噪声功率谱密度、带宽、噪声系数
- 算法：迭代停止阈值 \`\\epsilon\`、最大迭代次数、Monte-Carlo 实现次数
- 若缺任何一项，审稿人会要求补——先自己补齐。

## 4. 可直接套用的句式

**描述**：
- "Fig. X depicts \`<y>\` versus \`<x>\` for \`<参数设置>\`."
- "Fig. X compares \`<方案 A>\`, \`<方案 B>\` and \`<方案 C>\` under \`<条件>\`."

**量化**：
- "At \`<x 值>\`, the proposed scheme achieves \`<数值>\`, which is \`<差值>\` higher than \`<基线>\`."
- "The gain decreases monotonically from \`<v1>\` at \`<x1>\` to \`<v2>\` at \`<x2>\`."
- "Both curves coincide for \`<x < x0>\` and diverge beyond \`<x0>\`."

**机理**：
- "This behaviour follows from \\eqref{eq:N}: as \`<变量>\` grows, \`<项>\` dominates \`<项>\`."
- "The saturation is interference-limited rather than noise-limited, since \`<理由>\`."
- "The crossing point at \`<x0>\` marks the transition from a \`<机制 1>\`-limited regime to a \`<机制 2>\`-limited regime."

**范围与过渡**：
- "This conclusion is specific to \`<条件>\`; the opposite trend under \`<另一条件>\` is shown in Fig. Y."
- "We next isolate the effect of \`<变量>\` in Fig. Y."

## 5. 交付前自检
- [ ] 每句话都有图号或数值
- [ ] 所有引用的数值在图里真的能读到
- [ ] 每个增益都写明了相对基准
- [ ] 每张图都给了机理解释，且指回了具体式号
- [ ] 所有趋势都限定了测试范围，没有外推
- [ ] 参数表完整，可复现
- [ ] 正文没有重复 caption
- [ ] 没有形容词代替数字的句子`;

export const SKILL_SIMULATION_ANALYSIS_EN = `# Writing Simulation Results and Figure Analysis

## 0. The hard rule
**Every sentence must be anchored to a Fig./Table number or to a specific value read off a figure.** If it cannot be, delete the sentence.
Sentences that break this rule are the main target of this skill:
- Bad: "The proposed scheme shows excellent performance." (no figure, no number)
- Good: "In Fig. 5, the proposed scheme attains 4.1 bps/Hz at 10 dBm, versus 3.3 bps/Hz for equal power allocation."

## 1. Four steps per paragraph

One figure, one paragraph (two for a complex figure). The order is fixed; do not skip a step.

### Step 1 — describe the plot (one sentence)
State what is plotted against what. Do not interpret yet.
- Good: "Fig. 6 plots the average downlink SE versus the number of APs \`L\` for \`K = 40\` UEs and \`N = 4\` antennas per AP."
- Bad: "Fig. 6 shows the superiority of the proposed scheme." (a conclusion, and the axes are never named)

### Step 2 — quantify (one to three sentences, with numbers and the figure number)
Give actual readings: at which abscissa, what each scheme attains, and the absolute and relative gap.
- Good: "At \`L = 100\`, the proposed LSFD scheme reaches 5.6 bps/Hz while equal-weight combining reaches 4.2 bps/Hz, a gain of 33%. The gap narrows to 11% at \`L = 20\`."
- Bad: "The proposed scheme is significantly better than the benchmark."
- Always name the baseline of a percentage: write "a 33% gain over equal-weight combining".
- If the figure does not resolve an exact value, give a range ("between 5.5 and 5.7 bps/Hz"). Never invent "5.63".

### Step 3 — explain the mechanism (one to three sentences; this is what reviewers weigh most)
Explain **why** the curve has that shape, and point back to a specific term in the system model.

Standard explanations for standard shapes:
| Observation | Physical or mathematical cause to cite | Point back to |
| --- | --- | --- |
| Saturation at high SNR (a floor) | Interference-limited: the interference term in the SINR denominator scales with the numerator, so \`\\sigma^2\` becomes negligible | the SINR equation number |
| Diminishing returns in \`L\` | Macro-diversity grows logarithmically while pilot contamination accumulates linearly | channel estimation equation plus the pre-log factor |
| An interior optimum | Two opposing effects: a larger \`\\tau_p\` improves estimation but shrinks \`(1-\\tau_p/\\tau_c)\` | the pre-log factor equation |
| Curves crossing | Different mechanisms dominate on either side; the crossing marks the switch | give the abscissa of the crossing and the mechanism |
| Convergence in about 8 iterations | Monotonically non-decreasing objective, bounded above | the convergence proposition or lemma number |
| Collapse at large \`K\` | \`\\tau_p < K\` forces pilot reuse and contamination enters the estimation error | the pilot assignment scheme |

- Good: "This saturation arises because, as \`p\` grows, both the desired term and the inter-user interference term in \\eqref{eq:sinr} scale with \`p\`, so the SINR converges to an interference-limited ceiling independent of \`\\sigma^2\`."
- Bad: "This is because the proposed scheme is more efficient." (names no mechanism)
- Bad: "The gain comes from the better algorithm design."

### Step 4 — scope and transition (one sentence)
Bound the regime in which the conclusion holds, and lead into the next figure.
- Good: "This advantage holds for \`L \\ge 40\`; the small-\`L\` regime is examined separately in Fig. 7."
- Good: "Having established the SE gain, we next quantify its fronthaul cost in Fig. 8."

## 2. Prohibited

| Prohibited | Example | Why |
| --- | --- | --- |
| Unsupported causal attribution | "The gain is due to the deep learning module" with no ablation | Attribution needs an ablation or a derivation; otherwise state it as correlation |
| Turning a trend into a law | "The SE always increases with \`N\`" when only \`N \\le 8\` was simulated | Write "over the simulated range \`N \\le 8\`" |
| Inventing values | Quoting "at 12 dBm the SE is 4.4" when only 0/5/10/15 dBm were plotted | Cite plotted points only |
| Adjectives instead of numbers | "a dramatic improvement" | Give the percentage or the absolute value |
| Repeating the caption | Body text paraphrasing the caption | The body must add what the caption cannot say |
| Extrapolating | "This trend will continue for \`L > 500\`." | Delete, or label it explicitly as a conjecture with a stated basis |
| Confusing correlation with causation | "Because the curve rises, the algorithm converges." | The two statements are unrelated |

## 3. Parameter table requirements

The simulation section must open with a reproducible parameter table (\`Table I\`) covering at least:
- Geometry: area size, \`L\`, \`K\`, \`N\`, wrap-around or not, minimum AP-UE distance
- Channel: pathloss model by name and parameters (3GPP UMi, Hata-COST231, ...), shadowing standard deviation and decorrelation distance, spatial correlation model if any
- Coherence block: \`\\tau_c\`, \`\\tau_p\`, \`\\tau_u\`, \`\\tau_d\`
- Power: per-AP or per-UE transmit power, noise PSD, bandwidth, noise figure
- Algorithm: stopping threshold \`\\epsilon\`, iteration cap, number of Monte-Carlo realizations
Any missing row will be requested by a reviewer; supply it first.

## 4. Reusable sentence patterns

**Description**
- "Fig. X depicts \`<y>\` versus \`<x>\` for \`<settings>\`."
- "Fig. X compares \`<A>\`, \`<B>\` and \`<C>\` under \`<condition>\`."

**Quantification**
- "At \`<x>\`, the proposed scheme achieves \`<value>\`, which is \`<delta>\` above \`<baseline>\`."
- "The gain decreases monotonically from \`<v1>\` at \`<x1>\` to \`<v2>\` at \`<x2>\`."
- "The curves coincide for \`<x < x0>\` and diverge beyond \`<x0>\`."

**Mechanism**
- "This behaviour follows from \\eqref{eq:N}: as \`<variable>\` grows, \`<term>\` dominates \`<term>\`."
- "The saturation is interference-limited rather than noise-limited, since \`<reason>\`."
- "The crossing at \`<x0>\` marks the transition from a \`<mechanism 1>\`-limited to a \`<mechanism 2>\`-limited regime."

**Scope and transition**
- "This conclusion is specific to \`<condition>\`; the opposite trend under \`<other condition>\` appears in Fig. Y."
- "We next isolate the effect of \`<variable>\` in Fig. Y."

## 5. Pre-delivery checklist
- [ ] Every sentence carries a figure number or a value
- [ ] Every quoted value is actually readable from the figure
- [ ] Every gain names its baseline
- [ ] Every figure has a mechanism explanation pointing at an equation number
- [ ] Every trend is bounded by the simulated range; nothing is extrapolated
- [ ] The parameter table is complete and reproducible
- [ ] The body does not restate the caption
- [ ] No adjective stands in for a number`;
