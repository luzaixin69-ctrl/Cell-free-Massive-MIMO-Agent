/**
 * L3 reference material for the built-in skills.
 *
 * These documents are NEVER injected automatically. A skill body (L2) must name the
 * reference id explicitly, and the model (or the user) must then ask for it by calling
 * `load_skill_reference`. They are long on purpose — that is why they are L3.
 */

export type SkillReferenceDoc = {
  id: string;
  skillIds: string[];
  title: string;
  titleEn: string;
  /** One line shown in the UI and in the L2 pointer. */
  summary: string;
  content: string;
};

const IEEE_JOURNAL_ABBREV = `# IEEE 期刊 / 会议名称缩写对照表

参考文献表中期刊名必须使用 IEEE 官方缩写（IEEE Reference Guide / ISO 4）。
BibTeX 的 \`journal =\` 字段直接填右列。

## 1. IEEE Transactions（通信与信号处理方向常用）

| 全称 | IEEE 缩写 |
| --- | --- |
| IEEE Transactions on Wireless Communications | IEEE Trans. Wireless Commun. |
| IEEE Transactions on Communications | IEEE Trans. Commun. |
| IEEE Transactions on Signal Processing | IEEE Trans. Signal Process. |
| IEEE Transactions on Information Theory | IEEE Trans. Inf. Theory |
| IEEE Transactions on Vehicular Technology | IEEE Trans. Veh. Technol. |
| IEEE Transactions on Mobile Computing | IEEE Trans. Mobile Comput. |
| IEEE Transactions on Green Communications and Networking | IEEE Trans. Green Commun. Netw. |
| IEEE Transactions on Cognitive Communications and Networking | IEEE Trans. Cogn. Commun. Netw. |
| IEEE Transactions on Network Science and Engineering | IEEE Trans. Netw. Sci. Eng. |
| IEEE Transactions on Antennas and Propagation | IEEE Trans. Antennas Propag. |
| IEEE Transactions on Microwave Theory and Techniques | IEEE Trans. Microw. Theory Techn. |
| IEEE Transactions on Circuits and Systems I: Regular Papers | IEEE Trans. Circuits Syst. I, Reg. Papers |
| IEEE Transactions on Circuits and Systems II: Express Briefs | IEEE Trans. Circuits Syst. II, Exp. Briefs |
| IEEE/ACM Transactions on Networking | IEEE/ACM Trans. Netw. |
| IEEE Transactions on Industrial Informatics | IEEE Trans. Ind. Informat. |
| IEEE Transactions on Intelligent Transportation Systems | IEEE Trans. Intell. Transp. Syst. |
| IEEE Transactions on Machine Learning in Communications and Networking | IEEE Trans. Mach. Learn. Commun. Netw. |

## 2. IEEE Journals / Letters / Magazines

| 全称 | IEEE 缩写 |
| --- | --- |
| IEEE Journal on Selected Areas in Communications | IEEE J. Sel. Areas Commun. |
| IEEE Journal of Selected Topics in Signal Processing | IEEE J. Sel. Topics Signal Process. |
| IEEE Journal on Selected Areas in Information Theory | IEEE J. Sel. Areas Inf. Theory |
| IEEE Internet of Things Journal | IEEE Internet Things J. |
| IEEE Open Journal of the Communications Society | IEEE Open J. Commun. Soc. |
| IEEE Wireless Communications Letters | IEEE Wireless Commun. Lett. |
| IEEE Communications Letters | IEEE Commun. Lett. |
| IEEE Signal Processing Letters | IEEE Signal Process. Lett. |
| IEEE Antennas and Wireless Propagation Letters | IEEE Antennas Wireless Propag. Lett. |
| IEEE Communications Surveys and Tutorials | IEEE Commun. Surveys Tuts. |
| IEEE Communications Magazine | IEEE Commun. Mag. |
| IEEE Wireless Communications | IEEE Wireless Commun. |
| IEEE Network | IEEE Netw. |
| IEEE Vehicular Technology Magazine | IEEE Veh. Technol. Mag. |
| IEEE Signal Processing Magazine | IEEE Signal Process. Mag. |
| IEEE Access | IEEE Access |
| Proceedings of the IEEE | Proc. IEEE |

## 3. 会议（\`booktitle =\` 字段）

| 全称 | IEEE 缩写 |
| --- | --- |
| IEEE International Conference on Communications | in Proc. IEEE Int. Conf. Commun. (ICC) |
| IEEE Global Communications Conference | in Proc. IEEE Global Commun. Conf. (GLOBECOM) |
| IEEE Wireless Communications and Networking Conference | in Proc. IEEE Wireless Commun. Netw. Conf. (WCNC) |
| IEEE Vehicular Technology Conference | in Proc. IEEE Veh. Technol. Conf. (VTC) |
| IEEE International Symposium on Personal, Indoor and Mobile Radio Communications | in Proc. IEEE Int. Symp. Pers., Indoor Mobile Radio Commun. (PIMRC) |
| IEEE International Conference on Acoustics, Speech and Signal Processing | in Proc. IEEE Int. Conf. Acoust., Speech Signal Process. (ICASSP) |
| IEEE International Symposium on Information Theory | in Proc. IEEE Int. Symp. Inf. Theory (ISIT) |
| Asilomar Conference on Signals, Systems, and Computers | in Proc. Asilomar Conf. Signals, Syst., Comput. |
| IEEE International Conference on Computer Communications | in Proc. IEEE INFOCOM |

## 4. 非 IEEE 但常引用的刊物

| 全称 | 缩写 |
| --- | --- |
| Foundations and Trends in Signal Processing | Found. Trends Signal Process. |
| Nature Communications | Nature Commun. |
| Science | Science |
| Journal of Machine Learning Research | J. Mach. Learn. Res. |
| arXiv preprint | arXiv:XXXX.XXXXX |

## 5. 缩写规则（遇到表中没有的刊名时自己推）

1. 去掉所有虚词：of / on / the / and / in / for → 一律删除（\`IEEE Transactions on Communications\` → \`IEEE Trans. Commun.\`）。
   例外：\`IEEE/ACM\` 之类的联合署名保留斜杠。
2. 单词截断后加点：Transactions → Trans.、Communications → Commun.、Technology → Technol.、Processing → Process.、Information → Inf.、Journal → J.、Letters → Lett.、Magazine → Mag.、International → Int.、Conference → Conf.、Symposium → Symp.、Proceedings → Proc.、Networking → Netw.、Selected → Sel.、Topics → Topics（不缩）、Wireless → Wireless（不缩）、Signal → Signal（不缩）。
3. 单音节词和已经很短的词不缩写：IEEE、Access、Network（作刊名时）、Science、Nature。
4. 期刊名后不加逗号，卷期页按 \`vol. 19, no. 11, pp. 7141--7156, Nov. 2020\` 格式。
5. 月份缩写：Jan. Feb. Mar. Apr. May June July Aug. Sep. Oct. Nov. Dec.（May/June/July 不缩写）。

## 6. BibTeX 条目模板

\`\`\`bibtex
@article{bjornson2020scalable,
  author  = {E. Bj{\\"o}rnson and L. Sanguinetti},
  title   = {Scalable Cell-Free Massive {MIMO} Systems},
  journal = {IEEE Trans. Commun.},
  volume  = {68},
  number  = {7},
  pages   = {4247--4261},
  month   = jul,
  year    = {2020},
  doi     = {10.1109/TCOMM.2020.2987311}
}
\`\`\`
注意：
- 专有名词和缩写要用 \`{}\` 保护大小写（\`{MIMO}\`、\`{CSI}\`、\`{5G}\`），否则部分 bst 样式会转成小写。
- 页码用 en dash \`--\`。
- 作者名用 \`首字母. 姓\` 或 \`姓, 名\` 格式，全文统一。
- 非 ASCII 字符用 LaTeX 转义（\`Bj{\\"o}rnson\`）或确保编译用 XeLaTeX + \`fontspec\`。`;

const CHINGLISH_TABLE = `# 中式英语对照表（扩展版）

左列是中文母语作者在 IEEE 论文中实际写出的句子，右列是地道改法。按出现频率排序。

## 1. 开头与过渡

| 中式 | 地道 |
| --- | --- |
| With the rapid development of wireless communication, ... | Wireless networks are increasingly expected to ... |
| In recent years, more and more researchers have paid attention to ... | Recent work has focused on ... |
| As we all know, / It is well known that ... | （删除，直接陈述）/ It is established that ... |
| Nowadays, ... | （删除） |
| In this paper, we mainly study ... | This paper studies ... |
| First of all, ... | First, ... |
| Last but not least, ... | Finally, ... |
| On the one hand ... On the other hand ...（用于并列而非对比） | ... In addition, ...（对比时才用 on the other hand） |
| What's more, ... | Moreover, ... |
| Besides, ...（句首） | In addition, ... |
| Therefore, so we can get ... | Therefore, ... |

## 2. 论断与评价

| 中式 | 地道 |
| --- | --- |
| The proposed scheme has a good performance. | The proposed scheme achieves a higher SE than ... |
| The result is very ideal. | The result matches the analytical prediction within 2%. |
| This method is more superior than the existing one. | This method outperforms the existing one. |
| It can obtain a better result. | It yields a higher SE. |
| The performance will be greatly improved. | The SE increases by 18% at 10 dBm. |
| We can get the conclusion that ... | We conclude that ... |
| This proves that our method is effective. | This confirms that the proposed combiner suppresses inter-user interference. |
| obviously / apparently / needless to say | （删除） |
| The simulation results show the correctness of the theory. | The simulation results corroborate the analysis. |
| make the SINR become larger | increase the SINR |
| have a great influence on | strongly affects |
| play an important role in | （多数情况可删，或 contributes to） |

## 3. 方法与流程

| 中式 | 地道 |
| --- | --- |
| We adopt the method of MMSE to estimate the channel. | We estimate the channel using MMSE. |
| The problem is solved by using the method of SCA. | The problem is solved by SCA. |
| In order to solve this problem, we propose ... | To solve this problem, we propose ... |
| We do the simulation for 1000 times. | We run 1000 Monte-Carlo realizations. |
| The algorithm is carried out as follows. | The algorithm proceeds as follows. |
| After doing the above steps, we can get ... | These steps yield ... |
| It is needed to be noted that ... | Note that ... |
| We give the following assumption. | We assume the following. |
| The complexity is very high. | The complexity scales as O(K^3). |

## 4. 语法硬伤

| 中式 | 地道 | 原因 |
| --- | --- | --- |
| the Fig. 3 / the Table II / the Section IV | Fig. 3 / Table II / Section IV | 标号专名前不加冠词 |
| Fig. 3 shows that SE is increased. | Fig. 3 shows that the SE increases. | 特指加 the；主动优于被动 |
| Each APs serve K users. | Each AP serves K users. | each + 单数 |
| The number of APs are 100. | The number of APs is 100. | 主语是 number |
| There are many researches on this topic. | Much research has addressed this topic. | research 不可数 |
| The two schemes have obvious difference. | The two schemes differ markedly. | 名词堆叠改动词 |
| Compared with [5], our scheme is better. | Our scheme outperforms that of [5]. | 比较对象要对等（方案比方案） |
| Due to the reason that the pilot is reused, ... | Because the pilot is reused, ... | due to 后接名词不接从句 |
| Based on the above analysis, it can be concluded that ... | The analysis above shows that ... | 悬垂分词 |
| Suppose that the CSI is perfectly known, the SE is given by ... | If the CSI is perfectly known, the SE is given by ... | suppose 不能接主句 |
| The SE increases with the increase of L. | The SE increases with L. | 冗余 |
| different kinds of various schemes | various schemes | 语义重复 |
| in the field of cell-free massive MIMO area | in cell-free massive MIMO | 语义重复 |

## 5. 词汇误用

| 误用 | 正确 | 说明 |
| --- | --- | --- |
| effect（动词） | affect | effect 作动词意为「促成」 |
| ensure / insure / assure | ensure（确保） | 另两者是保险/向某人保证 |
| adopt / adapt | adopt（采用）/ adapt（适配） | — |
| principle / principal | principle（原理）/ principal（主要的） | — |
| respective / respectively | respective 是形容词 | "their respective SE" vs "A and B, respectively" |
| former / latter | 只能用于恰好两项 | 三项以上用 "the first / the second / the third" |
| i.e. / e.g. | i.e. 即 / e.g. 例如 | 两者后面都要加逗号（美式） |
| et al. / etc. | et al. 用于人名 / etc. 用于事物 | 不能混 |
| amount / number | amount 接不可数 / number 接可数 | "the number of APs" |
| less / fewer | less 接不可数 / fewer 接可数 | "fewer pilots" |
| comprise / compose | "A comprises B" = "A is composed of B" | 不说 "A is comprised of B" |
| magnitude / order of magnitude | 量值 / 数量级 | 别写 "improved by a magnitude" |

## 6. 被动语态与主语

IEEE 鼓励适度使用 "we"。全篇被动是典型的非母语痕迹。
- ❌ "In this paper, a novel scheme is proposed and the performance is analyzed."
- ✅ "This paper proposes a scheme and analyzes its performance."
- ✅ "We propose a scheme and analyze its performance."
- 但描述客观流程时被动仍自然：✅ "The channel is estimated during the pilot phase."
建议比例：方法与贡献用主动，系统流程与通用事实用被动。`;

const CELLFREE_NOTATION = `# Cell-free Massive MIMO 符号约定全表

本表以 Demir–Björnson–Sanguinetti《Foundations of User-Centric Cell-Free Massive MIMO》与
Ngo 等人的原始 cell-free 论文为基准。**全文一旦选定一套，不得中途更换。**

## 1. 网络与集合

| 符号 | 含义 | 维度 / 取值 | 备注 |
| --- | --- | --- | --- |
| \`L\` | AP 总数 | 正整数 | 不要用 \`M\`，\`M\` 留给总天线数 |
| \`N\` | 每 AP 天线数 | 正整数 | — |
| \`M = LN\` | 全网总天线数 | — | cellular 对比必须显式写 |
| \`K\` | UE 总数 | 正整数 | — |
| \`l\` | AP 索引 | \`1 \\le l \\le L\` | — |
| \`k, i\` | UE 索引 | \`1 \\le k,i \\le K\` | \`i\` 用于干扰用户 |
| \`\\mathcal{L}\` | 所有 AP 的集合 | \`|\\mathcal{L}| = L\` | — |
| \`\\mathcal{K}\` | 所有 UE 的集合 | \`|\\mathcal{K}| = K\` | — |
| \`\\mathcal{M}_k\` | 服务 UE \`k\` 的 AP 子集 | \`\\subseteq \\mathcal{L}\` | DCC 的核心 |
| \`\\mathcal{D}_l\` | AP \`l\` 服务的 UE 子集 | \`\\subseteq \\mathcal{K}\` | 与 \`\\mathcal{M}_k\` 对偶：\`l \\in \\mathcal{M}_k \\Leftrightarrow k \\in \\mathcal{D}_l\` |
| \`\\mathbf{D}_{kl}\` | DCC 对角指示矩阵 | \`N \\times N\` | \`\\mathbf{I}_N\` 若 \`l\` 服务 \`k\`，否则 \`\\mathbf{0}\` |
| \`\\mathcal{P}_k\` | 与 \`k\` 共用导频的 UE 集合 | \`\\subseteq \\mathcal{K}\` | 约定是否含 \`k\` 自身，全文统一 |

## 2. 相干块与导频

| 符号 | 含义 | 约束 |
| --- | --- | --- |
| \`\\tau_c\` | 相干块长度（符号） | \`\\tau_c = B_c T_c\` |
| \`\\tau_p\` | 导频长度（符号） | \`\\tau_p \\le \\tau_c\`，正交导频数 = \`\\tau_p\` |
| \`\\tau_u\` | 上行数据符号数 | \`\\tau_p + \\tau_u + \\tau_d \\le \\tau_c\` |
| \`\\tau_d\` | 下行数据符号数 | 同上 |
| \`\\bm{\\phi}_k\` | UE \`k\` 的导频序列 | \`\\tau_p \\times 1\`，\`\\|\\bm{\\phi}_k\\|^2 = \\tau_p\` |
| \`t_k\` | UE \`k\` 使用的导频索引 | \`1 \\le t_k \\le \\tau_p\` |
| 预对数因子 | 上行 \`\\tau_u/\\tau_c\`，下行 \`\\tau_d/\\tau_c\` | 常简记为 \`(1-\\tau_p/\\tau_c)\` |

## 3. 信道

| 符号 | 含义 | 维度 |
| --- | --- | --- |
| \`\\mathbf{h}_{kl}\` | UE \`k\` 到 AP \`l\` 的信道 | \`N \\times 1\`，复高斯 |
| \`\\mathbf{h}_{k}\` | UE \`k\` 到全网的堆叠信道 | \`LN \\times 1\` |
| \`\\beta_{kl}\` | 大尺度衰落系数 | 标量，\`= \\mathrm{tr}(\\mathbf{R}_{kl})/N\` |
| \`\\mathbf{R}_{kl}\` | 空间相关矩阵 | \`N \\times N\`，半正定，\`= \\mathbb{E}\\{\\mathbf{h}_{kl}\\mathbf{h}_{kl}^H\\}\` |
| \`\\hat{\\mathbf{h}}_{kl}\` | MMSE 信道估计 | \`N \\times 1\` |
| \`\\tilde{\\mathbf{h}}_{kl}\` | 估计误差 | \`N \\times 1\`，MMSE 下与 \`\\hat{\\mathbf{h}}_{kl}\` 独立 |
| \`\\bm{\\Phi}_{kl}\` | 导频相关的接收协方差 | \`N \\times N\`，\`= \\sum_{i\\in\\mathcal{P}_k} \\tau_p p_i \\mathbf{R}_{il} + \\sigma^2\\mathbf{I}_N\` |
| \`\\bm{\\Psi}_{kl}\` | 估计协方差 | \`= \\tau_p p_k \\mathbf{R}_{kl}\\bm{\\Phi}_{kl}^{-1}\\mathbf{R}_{kl}\` |

MMSE 估计式：\`\\hat{\\mathbf{h}}_{kl} = \\sqrt{p_k}\\,\\tau_p\\,\\mathbf{R}_{kl}\\,\\bm{\\Phi}_{kl}^{-1}\\,\\mathbf{y}^{p}_{t_k l}\`。

## 4. 发射与合并

| 符号 | 含义 | 维度 |
| --- | --- | --- |
| \`p_k\` | UE \`k\` 上行发射功率 | 标量，\`\\le p_{\\max}\` |
| \`\\rho_{kl}\` | AP \`l\` 分配给 UE \`k\` 的下行功率 | 标量，\`\\sum_k \\rho_{kl} \\le \\rho_{\\max}\` |
| \`\\mathbf{v}_{kl}\` | AP \`l\` 对 UE \`k\` 的合并向量 | \`N \\times 1\` |
| \`\\mathbf{v}_{k}\` | UE \`k\` 的全网合并向量 | \`LN \\times 1\` |
| \`\\mathbf{w}_{kl}\` | 下行预编码向量 | \`N \\times 1\` |
| \`a_{kl}\` | LSFD 权重 | 标量 |
| \`\\mathbf{a}_{k}\` | LSFD 权重向量 | \`|\\mathcal{M}_k| \\times 1\` |
| \`\\sigma^2\` | 噪声功率 | 标量，\`= N_0 B \\cdot NF\` |

常用合并器：
- MR：\`\\mathbf{v}_{kl} = \\hat{\\mathbf{h}}_{kl}\`
- L-MMSE：\`\\mathbf{v}_{kl} = p_k(\\sum_{i\\in\\mathcal{D}_l} p_i(\\hat{\\mathbf{h}}_{il}\\hat{\\mathbf{h}}_{il}^H + \\mathbf{C}_{il}) + \\sigma^2\\mathbf{I}_N)^{-1}\\hat{\\mathbf{h}}_{kl}\`
- P-MMSE：在 \`\\mathcal{M}_k\` 对应的堆叠维度上做同样的求逆，但只对部分用户集合求和。

## 5. 性能指标

| 符号 | 含义 |
| --- | --- |
| \`\\mathrm{SINR}_k\` | UE \`k\` 的有效 SINR |
| \`\\mathrm{SE}_k\` | 频谱效率，\`= \\frac{\\tau_u}{\\tau_c}\\log_2(1+\\mathrm{SINR}_k)\` bps/Hz |
| \`\\mathrm{SE}_{\\mathrm{sum}}\` | 和速率，\`= \\sum_k \\mathrm{SE}_k\` |
| 95%-likely SE | CDF 的 5% 分位点，cell-free 文献的标准指标 |
| \`\\mathrm{EE}\` | 能效，bits/Joule，分母要写清功耗模型 |

## 6. 容易出错的下标顺序

- \`\\beta_{kl}\`：**先用户后 AP**（Ngo 与 Demir 书都用这个顺序）。若全文写成 \`\\beta_{lk}\` 也可以，但不得混用。
- \`\\mathbf{R}_{kl}\` 与 \`\\mathbf{h}_{kl}\` 必须同序。
- 堆叠向量 \`\\mathbf{h}_k = [\\mathbf{h}_{k1}^T, \\dots, \\mathbf{h}_{kL}^T]^T\`：堆叠顺序按 AP 索引升序，全文一致。
- \`\\mathbf{D}_{kl}\` 与 \`\\mathbf{D}_{lk}\` 在某些论文里含义相反，首次出现必须显式定义。

## 7. 单位

| 量 | 单位 | 常见错误 |
| --- | --- | --- |
| 发射功率 | dBm 或 W | 图里标 dBm 正文写 W，不换算 |
| 噪声功率谱密度 | dBm/Hz（\`-174\`） | 漏掉噪声系数 |
| 带宽 | MHz | — |
| SE | bps/Hz | 写成 bit/s 是错的（没除带宽） |
| 和速率 | bps/Hz 或 Mbps | 两者不要混 |
| 能效 | bit/Joule | — |
| 面积 | m² 或 km² | wrap-around 后的有效面积要说明 |`;

const LATEX_RECIPES = `# IEEEtran 排版配方

可直接复制使用。全部在 \`\\documentclass[journal]{IEEEtran}\` 下验证过结构。

## 1. 算法块（algorithmic / algorithm）

\`\`\`latex
\\usepackage{algorithm}
\\usepackage{algpseudocode}   % algorithmicx 的一部分

\\begin{algorithm}[!t]
\\caption{Scalable LSFD Weight Computation}
\\label{alg:lsfd}
\\begin{algorithmic}[1]
\\Require $\\{\\mathbf{R}_{kl}\\}$, $\\{p_k\\}$, $\\mathcal{M}_k$, tolerance $\\epsilon$
\\Ensure $\\mathbf{a}_k$ for all $k$
\\For{$k = 1$ \\textbf{to} $K$}
  \\State Form $\\mathbf{F}_k \\in \\mathbb{C}^{|\\mathcal{M}_k| \\times |\\mathcal{M}_k|}$ using only $l \\in \\mathcal{M}_k$
  \\State $\\mathbf{a}_k \\gets \\mathbf{F}_k^{-1} \\mathbf{b}_k$
  \\If{$\\|\\mathbf{a}_k - \\mathbf{a}_k^{\\mathrm{prev}}\\| < \\epsilon$}
    \\State \\textbf{break}
  \\EndIf
\\EndFor
\\end{algorithmic}
\\end{algorithm}
\`\`\`
要点：
- 算法块放 \`[!t]\`，不要用 \`[H]\`（IEEEtran 下会破坏双栏平衡）。
- 行号用 \`[1]\`，正文复杂度分析要能引用到具体行（"line 2 of Algorithm \\ref{alg:lsfd}"）。
- 算法里出现的求逆维度必须与正文复杂度一致——这是审稿人核对 scalability 的入口。
- 算法太宽时用 \`algorithm*\` 跨栏，不要缩小字号。

## 2. 多子图（subfigure）

\`\`\`latex
\\usepackage{subcaption}

\\begin{figure}[!t]
  \\centering
  \\begin{subfigure}[b]{0.48\\columnwidth}
    \\includegraphics[width=\\textwidth]{fig_se_vs_L.pdf}
    \\caption{}\\label{fig:se_L}
  \\end{subfigure}
  \\hfill
  \\begin{subfigure}[b]{0.48\\columnwidth}
    \\includegraphics[width=\\textwidth]{fig_se_vs_K.pdf}
    \\caption{}\\label{fig:se_K}
  \\end{subfigure}
  \\caption{Average SE (a) versus $L$ for $K=40$ and (b) versus $K$ for $L=100$.}
  \\label{fig:se_pair}
\\end{figure}
\`\`\`
要点：
- 子图宽度用 \`0.48\\columnwidth\` 并配 \`\\hfill\`，留出栏间空隙；两个 \`0.5\` 会溢出。
- 子标题留空 \`\\caption{}\`，把 (a)/(b) 的说明写进主 caption，这是 IEEE 常见做法。
- 引用写 \`Fig. \\ref{fig:se_pair}(a)\`。
- 图一律用矢量格式（PDF / EPS）；位图至少 600 dpi。

## 3. 宽表格

\`\`\`latex
\\usepackage{booktabs}

\\begin{table*}[!t]
\\centering
\\caption{Complexity and Fronthaul Comparison}
\\label{tab:complexity}
\\setlength{\\tabcolsep}{5pt}
\\begin{tabular}{@{}lcccc@{}}
\\toprule
Scheme & CSI required & Complexity per block & Fronthaul (scalars/block) & Scalable \\\\
\\midrule
MR            & local inst.  & $O(\\tau_p N)$            & $\\tau_u$          & yes \\\\
L-MMSE        & local inst.  & $O(N^3 + |\\mathcal{D}_l| N^2)$ & $\\tau_u$    & yes \\\\
P-MMSE        & global inst. & $O(|\\mathcal{M}_k|^3 N^3)$ & $\\tau_c N$      & yes \\\\
Centralized MMSE & global inst. & $O(L^3 N^3)$          & $\\tau_c N$        & no  \\\\
\\bottomrule
\\end{tabular}
\\end{table*}
\`\`\`
要点：
- 三线表：只用 \`\\toprule\`、\`\\midrule\`、\`\\bottomrule\`，不要竖线、不要 \`\\hline\` 网格。
- \`@{}\` 去掉首尾多余的列间距。
- 表格 caption 在表**上方**（图的 caption 在下方），IEEE 强制。
- 窄表格用 \`table\`，超过 \`\\columnwidth\` 才用 \`table*\`。
- 需要进一步压缩时顺序是：\`\\tabcolsep\` → \`\\small\` → \`\\footnotesize\` → \`table*\`。

## 4. 附录长推导

\`\`\`latex
\\appendices
\\section{Proof of Theorem 1}
\\label{app:thm1}
\\renewcommand{\\theequation}{A.\\arabic{equation}}
\\setcounter{equation}{0}

The UatF bound follows from ...
\\begin{IEEEeqnarray}{rCl}
  \\mathbb{E}\\{\\cdot\\} & = & \\dots \\label{eq:a1}
\\end{IEEEeqnarray}
\`\`\`
要点：
- 用 \`\\appendices\`（复数）后接多个 \`\\section\`，IEEEtran 会自动编为 Appendix A / B。
- 只有一个附录时用 \`\\appendix\` 单数，标题就是 "Appendix"。
- 附录公式重新编号为 A.1、A.2，用上面的 \`\\renewcommand\` + \`\\setcounter\`。
- \`\\section*{Acknowledgment}\` 放在附录之后、参考文献之前。

## 5. 参考文献

\`\`\`latex
\\bibliographystyle{IEEEtran}
\\bibliography{IEEEabrv,refs}
\`\`\`
要点：
- \`IEEEabrv.bib\` 提供 \`IEEE_J_COMM\` 之类的缩写宏，\`journal = IEEE_J_COMM\`（不加花括号）会自动展开为正确缩写。
- 投稿前跑 \`bibtex\` 两遍 + \`pdflatex\` 两遍，确保没有 \`??\`。
- 检查 \`.blg\` 文件里的 warning，尤其 "empty journal" 和 "can't use both author and editor"。

## 6. 投稿版与预印本的差异

\`\`\`latex
% 双栏投稿版
\\documentclass[journal]{IEEEtran}

% 双倍行距单栏审阅版（部分期刊要求）
\\documentclass[journal,draftcls,onecolumn,12pt]{IEEEtran}
\`\`\`
\`draftcls\` 会把图位置标注出来而不实际排版图，方便审阅；最终投稿必须去掉。

## 7. 编译问题速查

| 日志信息 | 原因 | 处理 |
| --- | --- | --- |
| \`Overfull \\hbox (Xpt too wide)\` | 盒子超出栏宽 | 见主技能第 4 节的处理顺序 |
| \`LaTeX Warning: Reference 'xxx' undefined\` | 少跑一遍 | 再跑一次 pdflatex |
| \`Float(s) lost\` | 浮动体放在了不允许的位置（如脚注内） | 移到正常文本流 |
| \`Too many unprocessed floats\` | 连续浮动体太多 | 插入 \`\\clearpage\` 或分散放置 |
| \`! Missing $ inserted\` | 数学符号出现在文本模式 | 检查下划线、\`^\`、希腊字母 |
| \`Package hyperref Warning: Token not allowed\` | 标题里有数学或命令 | 用 \`\\texorpdfstring{$x$}{x}\` |
| XeLaTeX 下中文变方块 | 字体未指定 | \`\\usepackage{xeCJK}\` + \`\\setCJKmainfont{SimSun}\` |`;

export const SKILL_REFERENCES: SkillReferenceDoc[] = [
  {
    id: 'ieee-journal-abbrev',
    skillIds: ['builtin-ieee-academic-writing'],
    title: 'IEEE 期刊 / 会议名称缩写对照表',
    titleEn: 'IEEE Journal and Conference Title Abbreviations',
    summary: '参考文献表用的 IEEE 官方刊名缩写全表、缩写推导规则与 BibTeX 模板。',
    content: IEEE_JOURNAL_ABBREV,
  },
  {
    id: 'chinglish-table',
    skillIds: ['builtin-ieee-academic-writing'],
    title: '中式英语对照表（扩展版）',
    titleEn: 'Extended Chinglish Contrast Table',
    summary: '约 80 组中文母语作者实际写出的句子与地道改法，按出现频率排序。',
    content: CHINGLISH_TABLE,
  },
  {
    id: 'cellfree-notation',
    skillIds: ['builtin-cell-free-self-check'],
    title: 'Cell-free Massive MIMO 符号约定全表',
    titleEn: 'Cell-free Massive MIMO Notation Reference',
    summary: '网络集合、相干块、信道、合并器、性能指标的完整符号—维度—单位对照表。',
    content: CELLFREE_NOTATION,
  },
  {
    id: 'latex-recipes',
    skillIds: ['builtin-latex-math-typesetting'],
    title: 'IEEEtran 排版配方',
    titleEn: 'IEEEtran Typesetting Recipes',
    summary: '算法块、多子图、宽表格、附录、参考文献的可直接复制模板与编译问题速查表。',
    content: LATEX_RECIPES,
  },
];

export function findSkillReference(id: string): SkillReferenceDoc | undefined {
  return SKILL_REFERENCES.find((r) => r.id === id);
}

export function referencesForSkill(skillId: string): SkillReferenceDoc[] {
  return SKILL_REFERENCES.filter((r) => r.skillIds.includes(skillId));
}
