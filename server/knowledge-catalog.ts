export type RecommendedSource = {
  id: string;
  title: string;
  authorsOrVenue: string;
  year?: number;
  note: string;
  searchUrl: string;
  scholarUrl?: string;
  arxivUrl?: string;
  status: 'not-imported';
};

export type BuiltinCard = {
  id: string;
  topicId: string;
  title: string;
  category: string;
  content: string;
  sourceLabel: string;
};

export type KnowledgeTopic = {
  id: string;
  name: string;
  shortName: string;
  description: string;
  builtin: boolean;
  recommendedSources: RecommendedSource[];
};

const GUIDE_SOURCE_LABEL = '内置领域导览卡（结构化科研知识整理，非原始论文全文）';

function ieeeSearch(q: string): string {
  return `https://ieeexplore.ieee.org/search/searchresult.jsp?queryText=${encodeURIComponent(q)}`;
}

function scholarSearch(q: string): string {
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(q)}`;
}

function arxivSearch(q: string): string {
  return `https://arxiv.org/search/?query=${encodeURIComponent(q)}&searchtype=all`;
}

export const BUILTIN_TOPICS: KnowledgeTopic[] = [
  {
    id: 'cell-free-book',
    name: '核心专著（Cell-Free Book）',
    shortName: 'Cell-Free 核心专著',
    description:
      'Özlem Tuğfe Demir, Emil Björnson, Luca Sanguinetti 著《Foundations of User-Centric Cell-Free Massive MIMO》316 页真实分页原文索引 + 核心架构导览。',
    builtin: true,
    recommendedSources: [
      {
        id: 'rec-cf-1',
        title: 'Cell-Free Massive MIMO Versus Small Cells',
        authorsOrVenue: 'H. Q. Ngo, A. Ashikhmin, H. Yang, E. G. Larsson, and T. L. Marzetta · IEEE TWC (2017)',
        year: 2017,
        note: '无蜂窝大规模 MIMO 奠基之作，系统建立共轭波束/最大比处理下的闭式下行与上行频谱效率下界及最大最小功率控制，并与 Small-Cell 架构全面对比。',
        searchUrl: ieeeSearch('Cell-Free Massive MIMO Versus Small Cells Ngo 2017'),
        scholarUrl: scholarSearch('Cell-Free Massive MIMO Versus Small Cells Ngo Ashikhmin 2017'),
        arxivUrl: arxivSearch('Cell-Free Massive MIMO Versus Small Cells Ngo'),
        status: 'not-imported',
      },
      {
        id: 'rec-cf-2',
        title: 'Making Cell-Free Massive MIMO Competitive With MMSE Processing and Centralized Implementation',
        authorsOrVenue: 'E. Björnson and L. Sanguinetti · IEEE TWC (2020)',
        year: 2020,
        note: '提出 Level 1–4 协作分类体系，证明集中式 MMSE 与分布式 L-MMSE + LSFD 相比传统 MR 可带来数倍频谱效率跃升。',
        searchUrl: ieeeSearch('Making Cell-Free Massive MIMO Competitive With MMSE Processing'),
        scholarUrl: scholarSearch('Making Cell-Free Massive MIMO Competitive With MMSE Processing Bjornson Sanguinetti'),
        arxivUrl: arxivSearch('Making Cell-Free Massive MIMO Competitive With MMSE Processing'),
        status: 'not-imported',
      },
      {
        id: 'rec-cf-3',
        title: 'Scalable Cell-Free Massive MIMO Systems',
        authorsOrVenue: 'E. Björnson and L. Sanguinetti · IEEE TCOM (2020)',
        year: 2020,
        note: '给出网络可扩展性（Scalability）严格数学定义，提出用户中心动态协作簇（DCC）联合导频分配与 P-MMSE / LP-MMSE 可扩展收发方案。',
        searchUrl: ieeeSearch('Scalable Cell-Free Massive MIMO Systems Bjornson Sanguinetti'),
        scholarUrl: scholarSearch('Scalable Cell-Free Massive MIMO Systems Bjornson Sanguinetti 2020'),
        arxivUrl: arxivSearch('Scalable Cell-Free Massive MIMO Systems Bjornson'),
        status: 'not-imported',
      },
      {
        id: 'rec-cf-4',
        title: 'Ubiquitous Cell-Free Massive MIMO Communications',
        authorsOrVenue: 'G. Interdonato, E. Björnson, H. Q. Ngo, P. Frenger, and E. G. Larsson · EURASIP JWCN (2019)',
        year: 2019,
        note: '经典教程型综述，清晰梳理分布式架构、前传受限、下行导频训练、同步校准及实际部署工程挑战。',
        searchUrl: scholarSearch('Ubiquitous Cell-Free Massive MIMO Communications Interdonato Bjornson 2019'),
        scholarUrl: scholarSearch('Ubiquitous Cell-Free Massive MIMO Communications Interdonato'),
        arxivUrl: arxivSearch('Ubiquitous Cell-Free Massive MIMO Communications'),
        status: 'not-imported',
      },
      {
        id: 'rec-cf-5',
        title: 'Cell-Free Massive MIMO: A New Next-Generation Paradigm',
        authorsOrVenue: 'J. Zhang, S. Chen, Y. Lin, J. Zheng, B. Ai, and L. Hanzo · IEEE Access (2019)',
        year: 2019,
        note: '系统总结无蜂窝大规模 MIMO 与毫米波、非正交多址、硬件损伤及物理层安全结合的研究脉络。',
        searchUrl: ieeeSearch('Cell-Free Massive MIMO A New Next-Generation Paradigm Zhang Hanzo'),
        scholarUrl: scholarSearch('Cell-Free Massive MIMO A New Next-Generation Paradigm Zhang Chen 2019'),
        arxivUrl: arxivSearch('Cell-Free Massive MIMO New Next-Generation Paradigm'),
        status: 'not-imported',
      },
    ],
  },
  {
    id: 'isac',
    name: 'ISAC',
    shortName: 'ISAC',
    description: 'Cell-Free 通感一体化（Integrated Sensing and Communications）多基地协同探测、CRB 界与联合波束设计。',
    builtin: true,
    recommendedSources: [
      {
        id: 'rec-isac-1',
        title: 'Integrated Sensing and Communications: Toward Dual-Functional Wireless Networks for 6G and Beyond',
        authorsOrVenue: 'F. Liu, Y. Cui, C. Masouros, J. Xu, T. X. Han, Y. C. Eldar, and S. Buzzi · IEEE JSAC (2022)',
        year: 2022,
        note: 'ISAC 领域里程碑式综述，系统建立波形设计、通信-感知信息论边界（CRB-Rate / Mutual Information）与网络化协同感知框架。',
        searchUrl: ieeeSearch('Integrated Sensing and Communications Toward Dual-Functional Wireless Networks for 6G'),
        scholarUrl: scholarSearch('Integrated Sensing and Communications Toward Dual-Functional Wireless Networks for 6G Liu Cui 2022'),
        arxivUrl: arxivSearch('Integrated Sensing and Communications Toward Dual-Functional Wireless Networks'),
        status: 'not-imported',
      },
      {
        id: 'rec-isac-2',
        title: 'Cell-Free ISAC MIMO Systems: Joint Sensing and Communication Beamforming',
        authorsOrVenue: 'U. Demirhan and A. Alkhateeb · IEEE TCOM (2024)',
        year: 2024,
        note: '针对无蜂窝多站 ISAC 提出最大化感知 SNR 与满足通信 SINR 约束的联合波束赋形算法，分析单基地/多基地部署增益。',
        searchUrl: ieeeSearch('Cell-Free ISAC MIMO Systems Joint Sensing and Communication Beamforming'),
        scholarUrl: scholarSearch('Cell-Free ISAC MIMO Systems Joint Sensing and Communication Beamforming Demirhan Alkhateeb'),
        arxivUrl: arxivSearch('Cell-Free ISAC MIMO Systems Joint Sensing and Communication Beamforming'),
        status: 'not-imported',
      },
      {
        id: 'rec-isac-3',
        title: 'Multi-Static Target Detection and Power Allocation for Integrated Sensing and Communication in Cell-Free Massive MIMO',
        authorsOrVenue: 'Z. Behdad, Ö. T. Demir, K. W. Sung, E. Björnson, and C. Cavdar · IEEE TWC (2024)',
        year: 2024,
        note: '基于多基地无蜂窝架构研究 MAP 杂波抑制目标检测概率与联合功率分配，显式考虑直达 AP-to-AP 干扰与不完美 CSI。',
        searchUrl: ieeeSearch('Multi-Static Target Detection and Power Allocation Integrated Sensing Cell-Free Massive MIMO'),
        scholarUrl: scholarSearch('Multi-Static Target Detection and Power Allocation Cell-Free Massive MIMO Behdad Demir Bjornson'),
        arxivUrl: arxivSearch('Multi-Static Target Detection Power Allocation Cell-Free Massive MIMO'),
        status: 'not-imported',
      },
      {
        id: 'rec-isac-4',
        title: 'Cramér-Rao Bound Optimization for Joint Radar-Communication Beamforming',
        authorsOrVenue: 'F. Liu, Y.-F. Liu, A. Li, C. Masouros, and Y. C. Eldar · IEEE TSP (2022)',
        year: 2022,
        note: '奠定基于 CRB 最小化的 ISAC 联合波束优化方法论，针对点目标与扩展目标推导闭式 Fisher 信息矩阵与半正定松弛（SDR）求解。',
        searchUrl: ieeeSearch('Cramer-Rao Bound Optimization for Joint Radar-Communication Beamforming Liu'),
        scholarUrl: scholarSearch('Cramer-Rao Bound Optimization for Joint Radar-Communication Beamforming Liu Masouros Eldar 2022'),
        arxivUrl: arxivSearch('Cramer-Rao Bound Optimization Joint Radar-Communication Beamforming'),
        status: 'not-imported',
      },
      {
        id: 'rec-isac-5',
        title: 'Communication-Sensing Region for Cell-Free Massive MIMO ISAC Systems',
        authorsOrVenue: 'W. Mao, Y. Lu, C.-Y. Chi, B. Ai, Z. Zhong, and Z. Ding · IEEE TWC (2024)',
        year: 2024,
        note: '刻画无蜂窝大规模 MIMO ISAC 的通信-感知可达区域边界，分析发射/接收 AP 角色划分对空间自由度与干扰管理的影响。',
        searchUrl: ieeeSearch('Communication-Sensing Region for Cell-Free Massive MIMO ISAC Systems Mao'),
        scholarUrl: scholarSearch('Communication-Sensing Region for Cell-Free Massive MIMO ISAC Systems Mao Lu Ai'),
        arxivUrl: arxivSearch('Communication-Sensing Region Cell-Free Massive MIMO ISAC'),
        status: 'not-imported',
      },
      {
        id: 'rec-isac-6',
        title: 'Integrated Sensing and Communications: Recent Advances and Ten Open Challenges',
        authorsOrVenue: 'S. Lu, F. Liu, Y. Li, K. Zhang, H. Huang, et al. · IEEE IoTJ (2024)',
        year: 2024,
        note: '全面盘点 ISAC 十大前沿开放难题（含多节点异步协同、杂波建模、近场感知与硬件非理想性），适合引言与讨论章节引用。',
        searchUrl: ieeeSearch('Integrated Sensing and Communications Recent Advances and Ten Open Challenges'),
        scholarUrl: scholarSearch('Integrated Sensing and Communications Recent Advances and Ten Open Challenges Lu Liu 2024'),
        arxivUrl: arxivSearch('Integrated Sensing and Communications Recent Advances Ten Open Challenges'),
        status: 'not-imported',
      },
    ],
  },
  {
    id: 'swipt',
    name: 'SWIPT',
    shortName: 'SWIPT',
    description: '无蜂窝无线携能通信（SWIPT）、功率分割/时间切换（PS/TS）与非线性射频整流能量收集模型。',
    builtin: true,
    recommendedSources: [
      {
        id: 'rec-swipt-1',
        title: 'Practical Non-Linear Energy Harvesting Model and Resource Allocation for SWIPT Systems',
        authorsOrVenue: 'E. Boshkovska, D. W. K. Ng, N. Zlatanov, and R. Schober · IEEE Commun. Lett. (2015)',
        year: 2015,
        note: '提出广泛采用的 Sigmoid/Logistic 非线性射频整流能量收集（EH）模型，揭示传统线性 EH 模型在高输入功率饱和区的严重失配。',
        searchUrl: ieeeSearch('Practical Non-Linear Energy Harvesting Model and Resource Allocation for SWIPT'),
        scholarUrl: scholarSearch('Practical Non-Linear Energy Harvesting Model and Resource Allocation for SWIPT Boshkovska Ng Schober 2015'),
        arxivUrl: arxivSearch('Practical Non-Linear Energy Harvesting Model Resource Allocation SWIPT'),
        status: 'not-imported',
      },
      {
        id: 'rec-swipt-2',
        title: 'Fundamentals of Wireless Information and Power Transfer: From RF Energy Harvester Models to Signal and System Designs',
        authorsOrVenue: 'B. Clerckx, R. Zhang, R. Schober, D. W. K. Ng, D. I. Kim, and H. V. Poor · IEEE JSAC (2019)',
        year: 2019,
        note: 'SWIPT/WPT 权威综述，从整流电路物理非线性（二极管模型与高阶谐波）、波形设计到多天线波束赋形与 Rate-Energy 边界系统阐述。',
        searchUrl: ieeeSearch('Fundamentals of Wireless Information and Power Transfer From RF Energy Harvester Models'),
        scholarUrl: scholarSearch('Fundamentals of Wireless Information and Power Transfer Clerckx Zhang Schober Poor 2019'),
        arxivUrl: arxivSearch('Fundamentals of Wireless Information and Power Transfer Clerckx'),
        status: 'not-imported',
      },
      {
        id: 'rec-swipt-3',
        title: 'SWIPT-Enhanced Cell-Free Massive MIMO Networks',
        authorsOrVenue: 'G. Femenias, J. García-Morales, and F. Riera-Palou · IEEE TCOM (2021)',
        year: 2021,
        note: '建立无蜂窝大规模 MIMO 下行 SWIPT 与上行携能回传框架，推导空间相关信道下的下行采集能量与上行频谱效率闭式分析。',
        searchUrl: ieeeSearch('SWIPT-Enhanced Cell-Free Massive MIMO Networks Femenias'),
        scholarUrl: scholarSearch('SWIPT-Enhanced Cell-Free Massive MIMO Networks Femenias Garcia-Morales Riera-Palou 2021'),
        arxivUrl: arxivSearch('SWIPT-Enhanced Cell-Free Massive MIMO Networks'),
        status: 'not-imported',
      },
      {
        id: 'rec-swipt-4',
        title: 'Joint Power Control and LSFD for Wireless-Powered Cell-Free Massive MIMO',
        authorsOrVenue: 'Ö. T. Demir and E. Björnson · IEEE TWC (2021)',
        year: 2021,
        note: '在无蜂窝无线供电网络中联合优化下行能量波束、上行功率控制与 LSFD 权重，有效解决“双远近效应”并最大化最小用户速率。',
        searchUrl: ieeeSearch('Joint Power Control and LSFD for Wireless-Powered Cell-Free Massive MIMO'),
        scholarUrl: scholarSearch('Joint Power Control and LSFD for Wireless-Powered Cell-Free Massive MIMO Demir Bjornson 2021'),
        arxivUrl: arxivSearch('Joint Power Control LSFD Wireless-Powered Cell-Free Massive MIMO'),
        status: 'not-imported',
      },
      {
        id: 'rec-swipt-5',
        title: 'Wirelessly Powered Cell-Free IoT: Analysis and Optimization',
        authorsOrVenue: 'X. Wang, A. Ashikhmin, and X. Wang · IEEE IoTJ (2020)',
        year: 2020,
        note: '分析无蜂窝无线供电物联网中导频污染、不完美 CSI 对下行能量收集和上行吞吐量的耦合影响，提出可扩展功率控制策略。',
        searchUrl: ieeeSearch('Wirelessly Powered Cell-Free IoT Analysis and Optimization Wang Ashikhmin'),
        scholarUrl: scholarSearch('Wirelessly Powered Cell-Free IoT Analysis and Optimization Wang Ashikhmin 2020'),
        arxivUrl: arxivSearch('Wirelessly Powered Cell-Free IoT Analysis Optimization'),
        status: 'not-imported',
      },
      {
        id: 'rec-swipt-6',
        title: 'Multiuser MISO Beamforming for Simultaneous Wireless Information and Power Transfer',
        authorsOrVenue: 'J. Xu, L. Liu, and R. Zhang · IEEE TSP (2014)',
        year: 2014,
        note: '经典多用户 SWIPT 波束赋形文献，证明分离式信息/能量波束下 SDR 解的秩一性质并揭示专用能量波束（dedicated energy beams）的必要性。',
        searchUrl: ieeeSearch('Multiuser MISO Beamforming for Simultaneous Wireless Information and Power Transfer Xu Liu Zhang'),
        scholarUrl: scholarSearch('Multiuser MISO Beamforming for Simultaneous Wireless Information and Power Transfer Xu Liu Zhang 2014'),
        arxivUrl: arxivSearch('Multiuser MISO Beamforming Simultaneous Wireless Information Power Transfer'),
        status: 'not-imported',
      },
    ],
  },
  {
    id: 'ris-starris',
    name: 'RIS / STAR-RIS',
    shortName: 'RIS / STAR-RIS',
    description: '可重构智能表面（RIS）与全空间透反射表面（STAR-RIS）辅助无蜂窝网络的级联信道、能量守恒与耦合相移。',
    builtin: true,
    recommendedSources: [
      {
        id: 'rec-ris-1',
        title: 'STAR: Simultaneous Transmission and Reflection for 360° Coverage by Intelligent Surfaces',
        authorsOrVenue: 'Y. Liu, X. Mu, J. Xu, R. Schober, Y. Hao, H. V. Poor, and L. Hanzo · IEEE Wireless Commun. (2021)',
        year: 2021,
        note: 'STAR-RIS 架构权威导论，系统提出能量分割（ES）、模式切换（MS）和时间切换（TS）三大工作协议及电磁物理实现机理。',
        searchUrl: ieeeSearch('STAR Simultaneous Transmission and Reflection for 360 Coverage by Intelligent Surfaces'),
        scholarUrl: scholarSearch('STAR Simultaneous Transmission and Reflection for 360 Coverage Liu Mu Xu Schober 2021'),
        arxivUrl: arxivSearch('STAR Simultaneous Transmission Reflection 360 Coverage Intelligent Surfaces'),
        status: 'not-imported',
      },
      {
        id: 'rec-ris-2',
        title: 'Simultaneously Transmitting and Reflecting (STAR) RIS Aided Wireless Communications',
        authorsOrVenue: 'X. Mu, Y. Liu, L. Guo, J. Lin, and R. Schober · IEEE TWC (2022)',
        year: 2022,
        note: '针对 ES/MS/TS 三种协议建立单/多用户联合主被动波束优化问题，采用惩罚迭代与 SCA 求解并定量对比三类协议的性能适用区。',
        searchUrl: ieeeSearch('Simultaneously Transmitting and Reflecting STAR RIS Aided Wireless Communications Mu Liu'),
        scholarUrl: scholarSearch('Simultaneously Transmitting and Reflecting STAR RIS Aided Wireless Communications Mu Liu Schober 2022'),
        arxivUrl: arxivSearch('Simultaneously Transmitting Reflecting STAR RIS Aided Wireless Communications'),
        status: 'not-imported',
      },
      {
        id: 'rec-ris-3',
        title: 'STAR-RISs: Simultaneous Transmitting and Reflecting Reconfigurable Intelligent Surfaces',
        authorsOrVenue: 'J. Xu, Y. Liu, X. Mu, and O. A. Dobre · IEEE Commun. Lett. (2021)',
        year: 2021,
        note: '从无源电磁边界条件推导 STAR-RIS 透射与反射系数的物理耦合相移模型（coupled phase-shift model），奠定耦合相移约束研究基础。',
        searchUrl: ieeeSearch('STAR-RISs Simultaneous Transmitting and Reflecting Reconfigurable Intelligent Surfaces Xu Liu'),
        scholarUrl: scholarSearch('STAR-RISs Simultaneous Transmitting and Reflecting Reconfigurable Intelligent Surfaces Xu Liu Mu Dobre 2021'),
        arxivUrl: arxivSearch('STAR-RISs Simultaneous Transmitting Reflecting Reconfigurable Intelligent Surfaces Xu'),
        status: 'not-imported',
      },
      {
        id: 'rec-ris-4',
        title: 'A Joint Precoding Framework for Wideband Reconfigurable Intelligent Surface-Aided Cell-Free Network',
        authorsOrVenue: 'Z. Zhang and L. Dai · IEEE TSP (2021)',
        year: 2021,
        note: '提出宽带多 RIS 辅助无蜂窝网络的联合有源/无源预编码框架，结合分式规划（FP）与交替优化有效对抗多径宽带波束斜视。',
        searchUrl: ieeeSearch('Joint Precoding Framework Wideband Reconfigurable Intelligent Surface-Aided Cell-Free Network Zhang Dai'),
        scholarUrl: scholarSearch('A Joint Precoding Framework for Wideband Reconfigurable Intelligent Surface-Aided Cell-Free Network Zhang Dai 2021'),
        arxivUrl: arxivSearch('Joint Precoding Framework Wideband RIS Cell-Free Network Zhang Dai'),
        status: 'not-imported',
      },
      {
        id: 'rec-ris-5',
        title: 'Reconfigurable Intelligent Surface-Assisted Cell-Free Massive MIMO Systems Over Spatially-Correlated Channels',
        authorsOrVenue: 'T. Van Chien, H. Q. Ngo, S. Chatzinotas, M. Di Renzo, and B. Ottersten · IEEE TWC (2022)',
        year: 2022,
        note: '在空间相关信道下分析多 RIS 辅助 Cell-Free Massive MIMO 的上行信道估计与闭式频谱效率，揭示强直达链路与遮挡场景的增益边界。',
        searchUrl: ieeeSearch('Reconfigurable Intelligent Surface-Assisted Cell-Free Massive MIMO Systems Over Spatially-Correlated Channels'),
        scholarUrl: scholarSearch('Reconfigurable Intelligent Surface-Assisted Cell-Free Massive MIMO Spatially-Correlated Channels Van Chien Ngo 2022'),
        arxivUrl: arxivSearch('RIS-Assisted Cell-Free Massive MIMO Spatially-Correlated Channels Van Chien'),
        status: 'not-imported',
      },
      {
        id: 'rec-ris-6',
        title: 'Wireless Energy Transfer in RIS-Aided Cell-Free Massive MIMO Systems: Opportunities and Challenges',
        authorsOrVenue: 'E. Shi, J. Zhang, S. Chen, J. Zheng, Y. Zhang, D. W. K. Ng, and B. Ai · IEEE Commun. Mag. (2022)',
        year: 2022,
        note: '探讨 RIS 辅助无蜂窝携能通信的系统架构、级联信道估计开销与多目标部署优化策略，衔接 RIS + Cell-Free + SWIPT 方向。',
        searchUrl: ieeeSearch('Wireless Energy Transfer in RIS-Aided Cell-Free Massive MIMO Systems Shi Zhang'),
        scholarUrl: scholarSearch('Wireless Energy Transfer in RIS-Aided Cell-Free Massive MIMO Systems Shi Zhang Ai 2022'),
        arxivUrl: arxivSearch('Wireless Energy Transfer RIS-Aided Cell-Free Massive MIMO'),
        status: 'not-imported',
      },
    ],
  },
  {
    id: 'ma',
    name: 'MA（可移动天线）',
    shortName: 'MA 可移动天线',
    description: '可移动天线（Movable Antennas, MA）场响应信道模型、连续/离散位置优化与最小间距防互耦约束。',
    builtin: true,
    recommendedSources: [
      {
        id: 'rec-ma-1',
        title: 'Modeling and Performance Analysis for Movable Antenna Enabled Wireless Communications',
        authorsOrVenue: 'L. Zhu, W. Ma, and R. Zhang · IEEE TWC (2024)',
        year: 2024,
        note: 'MA 领域奠基文献，正式提出远场平面波下的场响应信道模型（Field-Response Channel Model），定量分析可移动区域尺寸与多径数对 SNR 增益的上限。',
        searchUrl: ieeeSearch('Modeling and Performance Analysis for Movable Antenna Enabled Wireless Communications Zhu Ma Zhang'),
        scholarUrl: scholarSearch('Modeling and Performance Analysis for Movable Antenna Enabled Wireless Communications Zhu Ma Zhang 2024'),
        arxivUrl: arxivSearch('Modeling and Performance Analysis for Movable Antenna Enabled Wireless Communications'),
        status: 'not-imported',
      },
      {
        id: 'rec-ma-2',
        title: 'MIMO Capacity Characterization for Movable Antenna Systems',
        authorsOrVenue: 'W. Ma, L. Zhu, and R. Zhang · IEEE TWC (2024)',
        year: 2024,
        note: '将 MA 推广至收发双端 MIMO 架构，通过交替优化收发天线位置与发射协方差矩阵重构信道奇异值分布，大幅提升空间复用容量。',
        searchUrl: ieeeSearch('MIMO Capacity Characterization for Movable Antenna Systems Ma Zhu Zhang'),
        scholarUrl: scholarSearch('MIMO Capacity Characterization for Movable Antenna Systems Ma Zhu Zhang 2024'),
        arxivUrl: arxivSearch('MIMO Capacity Characterization for Movable Antenna Systems'),
        status: 'not-imported',
      },
      {
        id: 'rec-ma-3',
        title: 'Movable-Antenna Enhanced Multiuser Communication via Antenna Position Optimization',
        authorsOrVenue: 'L. Zhu, W. Ma, B. Ning, and R. Zhang · IEEE TWC (2024)',
        year: 2024,
        note: '研究多用户上行/下行 MA 系统，提出基于梯度下降与 SCA 的连续位置优化算法，在保证最小阵元间距约束下显著降低发射功率。',
        searchUrl: ieeeSearch('Movable-Antenna Enhanced Multiuser Communication via Antenna Position Optimization Zhu'),
        scholarUrl: scholarSearch('Movable-Antenna Enhanced Multiuser Communication via Antenna Position Optimization Zhu Ma Ning Zhang'),
        arxivUrl: arxivSearch('Movable-Antenna Enhanced Multiuser Communication via Antenna Position Optimization'),
        status: 'not-imported',
      },
      {
        id: 'rec-ma-4',
        title: 'Movable Antennas for Wireless Communication: Opportunities and Challenges',
        authorsOrVenue: 'L. Zhu, W. Ma, and R. Zhang · IEEE Commun. Mag. (2024)',
        year: 2024,
        note: 'MA 权威杂志级综述，系统对比 MA 与传统 FPA、天线选择（AS）及流体天线（FA）的硬件架构、响应速度、场响应信道估计与未来方向。',
        searchUrl: ieeeSearch('Movable Antennas for Wireless Communication Opportunities and Challenges Zhu Ma Zhang'),
        scholarUrl: scholarSearch('Movable Antennas for Wireless Communication Opportunities and Challenges Zhu Ma Zhang 2024'),
        arxivUrl: arxivSearch('Movable Antennas for Wireless Communication Opportunities Challenges'),
        status: 'not-imported',
      },
      {
        id: 'rec-ma-5',
        title: 'Movable-Antenna Array Empowered Beamforming: To Enhance Signals or to Nullify Interferences?',
        authorsOrVenue: 'L. Zhu, W. Ma, and R. Zhang · IEEE WCL (2023)',
        year: 2023,
        note: '揭示 MA 阵列波束赋形的几何机理：通过调整阵元间距同时实现期望方向主瓣增强与干扰方向深零陷（full array gain + interference nulling）。',
        searchUrl: ieeeSearch('Movable-Antenna Array Empowered Beamforming To Enhance Signals or to Nullify Interferences'),
        scholarUrl: scholarSearch('Movable-Antenna Array Empowered Beamforming To Enhance Signals or to Nullify Interferences Zhu Ma Zhang 2023'),
        arxivUrl: arxivSearch('Movable-Antenna Array Empowered Beamforming Enhance Signals Nullify Interferences'),
        status: 'not-imported',
      },
      {
        id: 'rec-ma-6',
        title: 'Joint Beamforming and Antenna Position Optimization for Movable Antenna-Assisted Spectrum Sharing',
        authorsOrVenue: 'X. Wei, W. Mei, D. Wang, B. Ning, and Z. Chen · IEEE WCL (2024)',
        year: 2024,
        note: '探讨受干扰门限约束下的 MA 联合波束与位置优化，展示离散栅格搜索（discrete sampling）与连续 MM/SCA 优化的复杂度-性能折中。',
        searchUrl: ieeeSearch('Joint Beamforming and Antenna Position Optimization for Movable Antenna-Assisted Spectrum Sharing'),
        scholarUrl: scholarSearch('Joint Beamforming and Antenna Position Optimization Movable Antenna Spectrum Sharing Wei Mei 2024'),
        arxivUrl: arxivSearch('Joint Beamforming Antenna Position Optimization Movable Antenna'),
        status: 'not-imported',
      },
    ],
  },
  {
    id: 'fa',
    name: 'FA（流体天线）',
    shortName: 'FA 流体天线',
    description: '流体天线系统（Fluid Antenna System, FAS）高密度端口选择、强空间相关信道与流体天线多址接入（FAMA）。',
    builtin: true,
    recommendedSources: [
      {
        id: 'rec-fa-1',
        title: 'Fluid Antenna Systems',
        authorsOrVenue: 'K.-K. Wong, A. Shojaeifard, K.-F. Tong, and Y. Zhang · IEEE TWC (2021)',
        year: 2021,
        note: 'FAS 奠基之作，建立一维有限孔径内高密度 N 端口流体天线空间相关信道模型，推导中断概率下界并证明即使单射频链亦可超越多天线 MRC。',
        searchUrl: ieeeSearch('Fluid Antenna Systems Wong Shojaeifard Tong Zhang 2021'),
        scholarUrl: scholarSearch('Fluid Antenna Systems Wong Shojaeifard Tong Zhang IEEE TWC 2021'),
        arxivUrl: arxivSearch('Fluid Antenna Systems Wong Shojaeifard Tong'),
        status: 'not-imported',
      },
      {
        id: 'rec-fa-2',
        title: 'Fluid Antenna Multiple Access',
        authorsOrVenue: 'K.-K. Wong and K.-F. Tong · IEEE TWC (2022)',
        year: 2022,
        note: '提出流体天线多址接入（FAMA），仅依靠接收端切换至瞬时同频干扰深衰落端口即可实现免复杂预编码的多用户并发通信。',
        searchUrl: ieeeSearch('Fluid Antenna Multiple Access Wong Tong 2022'),
        scholarUrl: scholarSearch('Fluid Antenna Multiple Access Wong Tong IEEE TWC 2022'),
        arxivUrl: arxivSearch('Fluid Antenna Multiple Access Wong Tong'),
        status: 'not-imported',
      },
      {
        id: 'rec-fa-3',
        title: 'An Information-Theoretic Characterization of MIMO-FAS: Optimization, Diversity-Multiplexing Tradeoff and q-Outage Capacity',
        authorsOrVenue: 'W. K. New, K.-K. Wong, H. Xu, K.-F. Tong, and C.-B. Chae · IEEE TWC (2024)',
        year: 2024,
        note: '系统刻画 MIMO-FAS 的信息论容量、分集-复用权衡（DMT）与端口选择联合优化算法，衔接多端口流体阵列与大规模 MIMO。',
        searchUrl: ieeeSearch('Information-Theoretic Characterization of MIMO-FAS New Wong Xu Tong Chae'),
        scholarUrl: scholarSearch('An Information-Theoretic Characterization of MIMO-FAS New Wong 2024'),
        arxivUrl: arxivSearch('Information-Theoretic Characterization MIMO-FAS New Wong'),
        status: 'not-imported',
      },
      {
        id: 'rec-fa-4',
        title: 'Fluid Antenna System: New Insights on Outage Probability and Diversity Gain',
        authorsOrVenue: 'W. K. New, K.-K. Wong, H. Xu, K.-F. Tong, and C.-B. Chae · IEEE TWC (2024)',
        year: 2024,
        note: '采用更精确的块对角相关矩阵近似替代早期单参考端口模型，澄清 Jakes 空间相关矩阵特征值谱对 FAS 真实分集阶数的影响。',
        searchUrl: ieeeSearch('Fluid Antenna System New Insights on Outage Probability and Diversity Gain'),
        scholarUrl: scholarSearch('Fluid Antenna System New Insights on Outage Probability and Diversity Gain New Wong 2024'),
        arxivUrl: arxivSearch('Fluid Antenna System New Insights Outage Probability Diversity Gain'),
        status: 'not-imported',
      },
      {
        id: 'rec-fa-5',
        title: 'Fluid Antenna With Linear MMSE Channel Estimation for Large-Scale Cellular Networks',
        authorsOrVenue: 'C. Skouroumounis and I. Krikidis · IEEE TCOM (2023)',
        year: 2023,
        note: '针对高密度端口 CSI 估计开销大的痛点，利用空间相关性提出仅估计少量锚点端口即可重构全孔径信道的线性 MMSE 估计方案。',
        searchUrl: ieeeSearch('Fluid Antenna With Linear MMSE Channel Estimation for Large-Scale Cellular Networks'),
        scholarUrl: scholarSearch('Fluid Antenna With Linear MMSE Channel Estimation for Large-Scale Cellular Networks Skouroumounis Krikidis 2023'),
        arxivUrl: arxivSearch('Fluid Antenna Linear MMSE Channel Estimation'),
        status: 'not-imported',
      },
      {
        id: 'rec-fa-6',
        title: 'Bruce Lee-Inspired Fluid Antenna System: Six Research Topics and the Potentials for 6G',
        authorsOrVenue: 'K.-K. Wong, K.-F. Tong, Y. Shen, Y. Chen, and Y. Zhang · Front. Commun. Netw. (2022)',
        year: 2022,
        note: '梳理 FAS 六大核心研究方向（硬件实现、空间相关建模、FAMA、端口估计、ISAC/SWIPT 融合及 6G 应用场景），非常适合快速入门。',
        searchUrl: scholarSearch('Bruce Lee-Inspired Fluid Antenna System Six Research Topics Wong Tong 2022'),
        scholarUrl: scholarSearch('Bruce Lee-Inspired Fluid Antenna System Wong Tong 2022'),
        arxivUrl: arxivSearch('Fluid Antenna System Six Research Topics 6G Wong'),
        status: 'not-imported',
      },
    ],
  },
];

export const BUILTIN_SUBTOPIC_CARDS: BuiltinCard[] = [
  // ==================== Core Cell-Free Monograph Topic (4 cards) ====================
  {
    id: 'card-cf-1',
    topicId: 'cell-free-book',
    title: '用户中心动态协作簇（DCC）与网络可扩展性定义',
    category: '系统模型',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '在 Canonical Cell-Free Massive MIMO 中，全部 L 个 AP 同时服务全部 K 个用户，导致前传负载与矩阵求逆随 K 线性/三次方发散，无法在实际大网落地。用户中心动态协作簇（Dynamic Cooperation Clustering, DCC）通过定义二元对角矩阵 D_{kl} ∈ {0, I_N} 限定 AP l 仅服务其邻近用户集合 D_l。若满足 K → ∞ 时单 AP 的信道估计复杂度、合并/预编码计算量、功率控制开销与前传速率均保持有限上界（例如 |D_l| ≤ τ_p），则系统具备严格可扩展性（Scalability）。',
  },
  {
    id: 'card-cf-2',
    topicId: 'cell-free-book',
    title: 'CPU–AP 协作等级（Level 1–4）与典型合并/预编码器',
    category: '方法与算法',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      'Demir–Björnson–Sanguinetti 专著将上行处理划分为 4 个协作等级：Level 4（完全集中式）由 CPU 汇总全部 AP 接收信号并计算联合 MMSE 或可扩展的 Partial-MMSE (P-MMSE) 合并向量；Level 3（分布式本地合并 + LSFD）由各 AP 基于本地 CSI 执行 Local-MMSE (L-MMSE) / Local Partial-MMSE (LP-MMSE) / MR 合并后将软估计送往 CPU，CPU 利用统计 CSI 优化大尺度衰落解码（LSFD）权重；Level 2 为等权平均；Level 1 退化为无协作 Small-Cell。下行同理通过上行-下行对偶性构造 P-MMSE / LP-MMSE / MR 预编码。',
  },
  {
    id: 'card-cf-3',
    topicId: 'cell-free-book',
    title: '空间相关瑞利衰落、导频污染与 MMSE 信道估计',
    category: '关键假设',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '每个相干块包含 τ_c 个符号，划分为上行导频 τ_p、上行数据 τ_u 与下行数据 τ_d（τ_p + τ_u + τ_d ≤ τ_c）。设用户 k 与多天线 AP l 间信道 h_{kl} ~ CN(0, R_{kl})，其中 R_{kl} 刻画大尺度路径损耗与空间相关性。当 K > τ_p 时不可避免发生导频复用（集合 P_k）。AP l 的 MMSE 估计为 ĥ_{kl} = √(p_k τ_p) R_{kl} Ψ_{kl}^{-1} y_{t_k,l}^p，其中 Ψ_{kl} = ∑_{i ∈ P_k} p_i τ_p R_{il} + σ^2 I_N。导频分配（如基于主导 AP 的贪心分配）核心目标是令共享同导频的用户在空间上尽量远离且空间相关子空间近似正交。',
  },
  {
    id: 'card-cf-4',
    topicId: 'cell-free-book',
    title: 'UatF 硬化下界 vs. 集中式瞬时 CSI 下界与审稿避坑',
    category: '审稿高频质疑',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '评估下行/分布式上行频谱效率时常用 Use-and-then-Forget (UatF) 下界，仅依赖信道期望增益 |E{g_{kk}}|² 与干扰二阶矩，无需向用户发送下行导频，但要求足够强的信道硬化（channel hardening）。在稀疏单天线 AP 场景下信道硬化较弱，UatF 界可能明显偏保守；集中式 Level 4 上行则可直接利用 CPU 已知的估计 CSI 计算更紧致的瞬时 CSI 下界。审稿人常质疑：1) 漏写预对数因子 (1 - τ_p/τ_c)；2) 将依赖瞬时 CSI 的集中式界与 UatF 界直接对比而未注明前传与导频开销差异；3) 声称可扩展却使用了全网 K×K 矩阵求逆。',
  },

  // ==================== ISAC Subtopic (5 cards) ====================
  {
    id: 'card-isac-1',
    topicId: 'isac',
    title: 'Cell-Free ISAC 系统模型与多基地（Multistatic）信道建模',
    category: '系统模型',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '无蜂窝 ISAC 将分布式 AP 划分为发射 AP 集合 L_t 与感知接收 AP 集合 L_r（多基地架构避免单基地全双工极强自干扰，同时提供天然空间分集视角）。发射信号 x_l = ∑_k w_{lk} s_k + ∑_j w_{lj}^s s_j^s 同时承载通信数据与专用感知流（可选）。目标回波级联信道通常建模为双基地路径损耗 + 复雷达散射截面（RCS）α_{tr} ~ CN(0, σ_{rcs}^2) 与阵列导向矢量外积 a_r(θ_r) a_t^H(θ_t)，同时必须显式刻画发射 AP 到接收 AP 的直达干扰信道 H_{lt,lr} 与环境杂波（clutter）。',
  },
  {
    id: 'card-isac-2',
    topicId: 'isac',
    title: 'ISAC 核心优化问题与主流求解算法（SDR / FP / WMMSE / SCA）',
    category: '方法与算法',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '典型优化目标分为三类：1) 给定各 UE 最低 SINR 门限 γ_k，最小化目标角度/位置估计的克拉美罗界（CRB）或最大化感知 SNR / 检测概率 P_D；2) 给定感知 CRB ≤ ε_crb 或波束图匹配误差门限，最大化通信和速率（WSR）或最大最小用户速率；3) 加权多目标刻画通信-感知 Pareto 边界。由于 SINR 约束呈分式二次型、CRB 含 Fisher 信息矩阵（FIM）求逆，主流求解框架结合半正定松弛（SDR，配合 Schur 补将 CRB 转化为 LMI 约束）、分式规划（FP / Quadratic Transform）、WMMSE 与逐次凸逼近（SCA），并在秩一松弛不紧致时通过高斯随机化或惩罚凹凸过程（P-CCP）恢复秩一解。',
  },
  {
    id: 'card-isac-3',
    topicId: 'isac',
    title: '关键性能指标与 CRB–Rate 物理权衡机理',
    category: '性能指标与权衡',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '通信侧核心指标为可达和频谱效率（Sum SE）、每用户 SINR 与中断概率；感知侧需按任务区分：目标检测用恒虚警率（CFAR）下的检测概率 P_D 与感知 SNR，参数估计（角度/距离/多普勒/二维坐标）用克拉美罗下界（CRB / CRLB）或根均方误差（RMSE），波形质量则看发射波束图主瓣增益与旁瓣电平。通信与感知存在根本子空间权衡：增大发射 AP 协作自由度与引入专用感知流（dedicated sensing beams）可扩展感知子空间秩，避免多目标估计时 FIM 奇异，但在总功率受限时会对通信 SINR 形成挤压。',
  },
  {
    id: 'card-isac-4',
    topicId: 'isac',
    title: 'Cell-Free ISAC 常见对比基线与仿真参数设置',
    category: '对比基线与仿真',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      'IEEE 审稿认可的对比基线通常包括：1) 通信优先（Comm-Only）与感知优先（Sensing-Only）极端端点以界定 Pareto 边界；2) 时分/频分正交通信-感知（TDMA/FDMA Separation）证明一体化波束复用增益；3) 单基地共址 Massive MIMO ISAC（Co-located）对比多基地分布式几何分集增益；4) 仅使用通信流复用（无专用感知流）vs. 联合通信+专用感知流；5) 固定 AP 角色划分 vs. 优化 AP 发射/接收模式选择。仿真须明确载频、相干处理间隔（CPI）快拍数 T、目标 RCS 方差、杂波干扰强度与每 AP 发射功率。',
  },
  {
    id: 'card-isac-5',
    topicId: 'isac',
    title: 'Cell-Free ISAC 的 IEEE 审稿高频质疑点与应对策略',
    category: '审稿高频质疑',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '高频审稿质疑点包括：1) 多基地时间/载频/相位同步假设——若假设理想相干多基地联合估计，审稿人极易追问残余相位偏移影响，建议至少明确非相干/相干定位区分或补充相位误差鲁棒性讨论；2) AP-to-AP 直达干扰忽略不合理——需说明已假设已知静态拓扑并执行一定抑制因子（如 -90 dB）下的残余直达干扰建模；3) 感知快拍数 T 过小导致采样协方差误差——应校验样本均方误差与理论 CRB 在中/高 SNR 区是否渐近吻合；4) 多目标扩展时 FIM 维数与通信流秩约束。',
  },

  // ==================== SWIPT Subtopic (5 cards) ====================
  {
    id: 'card-swipt-1',
    topicId: 'swipt',
    title: 'Cell-Free SWIPT 架构、PS/TS 接收机与非线性整流信道建模',
    category: '系统模型',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '分布式 AP 显著缩短射频能量传输距离并削弱路径损耗指数衰减，使 Cell-Free 天然适配低功耗物联网携能通信。接收机常见两种物理架构：功率分割（Power Splitting, PS，将接收信号按比例 ρ_k ∈ (0,1) 送入信息解码 ID，1-ρ_k 送入能量收集 EH，需计入 ID 电路附加基带噪声 σ_c^2）与时间切换（Time Switching, TS）。实际射频整流器存在低功率开启灵敏度死区与高功率二极管击穿饱和，必须采用非线性 EH 模型（如 Boshkovska Sigmoid 模型 P_EH = [M/(1+exp(-a(P_in-b))) - M·Ω]/(1-Ω)）替代理想线性 η·P_in 近似。',
  },
  {
    id: 'card-swipt-2',
    topicId: 'swipt',
    title: 'SWIPT 联合优化问题与主流算法（AO / SCA / WMMSE / SDR）',
    category: '方法与算法',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '核心优化通常是在每 AP 发射功率约束 ∑_k ||w_{lk}||² ≤ P_l^max 与每 UE 最低采集能量门限 E_k ≥ E_k^min（及 PS 比例 0 ≤ ρ_k ≤ 1）下，最大化通信加权和速率（WSR）、最大最小公平速率（Max-Min SE）或最小化总发射功率。关键转化技巧：由于 Sigmoid 非线性整流函数严格单调递增，每用户的最小采集能量约束 E_k ≥ E_k^min 可无损等价转化为最小接收射频功率约束 P_in,k ≥ P_req,k = b - (1/a)ln(...)！随后利用交替优化（AO）解耦波束向量 w_{lk} 与分割比 ρ_k，波束子问题常用 WMMSE / FP + SCA（利用一阶泰勒下界处理凹化的接收 RF 功率下界约束）或 SDR 求解。',
  },
  {
    id: 'card-swipt-3',
    topicId: 'swipt',
    title: 'Rate–Energy 权衡边界、专用能量波束与双远近效应',
    category: '性能指标与权衡',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      'SWIPT 的根本物理权衡体现在 Rate–Energy (R–E) 区域：信息解码（ID）要求低噪声、低同频干扰（高 SINR，通常约 -100 dBm 即可解码），而射频能量收集（EH）要求高总入射功率（通常需 -20 至 0 dBm 级，且同频干扰信号与专用能量波束反而有助于充能！）。在多用户分离式 ID/EH 场景中，当信道空间相关或用户数大于自由度时，引入专用能量波束（dedicated energy beams，伪随机已知信号，可被 ID 接收机先验消除或直接作为能量源）能显著拓宽 R–E 边界。在“下行充能 + 上行回传”的 WPCN 场景下，还需通过功率控制与 LSFD 克服双远近效应（doubly near–far effect）。',
  },
  {
    id: 'card-swipt-4',
    topicId: 'swipt',
    title: 'Cell-Free SWIPT 常见对比基线与关键仿真参数',
    category: '对比基线与仿真',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '核心对比基线包括：1) 固定功率分割比（Fixed PS, 如 ρ_k = 0.5）vs. 联合优化动态 ρ_k；2) 传统 TS 协议 vs. PS 协议；3) 基于线性 EH 模型设计的波束代入真实非线性整流器评估（展示线性近似导致大量用户无法满足 E_min 的严重失配）；4) 共址 Massive MIMO SWIPT 或 Small-Cell SWIPT 对比分布式 Cell-Free 缩短能量传输距离的增益；5) 最大比（MR / MRT）低复杂度波束 vs. 联合优化波束。仿真须明确天线噪声 σ_a^2 与基带电路噪声 σ_c^2、非线性整流参数 (M, a, b)、路径损耗参考距离与最小能量门限（μW / mW 级）。',
  },
  {
    id: 'card-swipt-5',
    topicId: 'swipt',
    title: 'SWIPT 论文的 IEEE 审稿高频质疑点与自查要点',
    category: '审稿高频质疑',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '审稿人高频质疑点：1) 仍采用理想线性 EH 模型——除非论文核心是纯闭式统计界分析，否则强烈建议使用非线性整流模型或至少在仿真中对比非线性失配；2) 忽略 PS 接收机电路转换噪声 σ_c^2——若 σ_c^2 = 0，则 ρ_k → 0 时 SINR 竟然不变，导致物理谬误（几乎全部能量拿去 EH 仍不影响速率），因此必须包含非零 σ_c^2；3) 能量收集门限 E_min 设置过松（始终处于非激活约束）或过高导致大量随机拓扑无可行解——需说明可行性检验与初始化方法；4) 未区分完美 CSI 与导频估计 CSI 下波束对准损失对 EH 效率的放大影响。',
  },

  // ==================== RIS / STAR-RIS Subtopic (5 cards) ====================
  {
    id: 'card-ris-1',
    topicId: 'ris-starris',
    title: 'RIS 与 STAR-RIS 级联信道模型、ES/MS/TS 协议与物理耦合约束',
    category: '系统模型',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '常规反射式 RIS 仅覆盖同侧 180° 半空间，而 STAR-RIS（Simultaneously Transmitting and Reflecting RIS）通过支持透射与反射实现 360° 全空间覆盖。对于第 m 个无源无损 STAR-RIS 单元，透射系数 √(β_m^t) e^{jθ_m^t} 与反射系数 √(β_m^r) e^{jθ_m^r} 构成对角矩阵 Θ_t, Θ_r，等效级联信道为 h_{kl}^eff = h_{kl}^d + G_l^H Θ_{s_k} f_k（s_k ∈ {t, r}）。能量分割（ES）协议满足无源能量守恒 β_m^t + β_m^r = 1（幅度平方和为 1）；在严格无源无损电磁边界条件下还须满足耦合相移约束（coupled phase-shift model）：cos(θ_m^t - θ_m^r) = 0，即 |θ_m^t - θ_m^r| = π/2 或 3π/2。模式切换（MS）则限制 β_m^t, β_m^r ∈ {0, 1}。',
  },
  {
    id: 'card-ris-2',
    topicId: 'ris-starris',
    title: 'STAR-RIS 无源波束与耦合相移主流求解算法（PDD / MM / Manifold / AO）',
    category: '方法与算法',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      'STAR-RIS 优化的核心难点在于非凸模约束（β_m^t + β_m^r = 1）、离散二元约束（MS）以及透反射耦合相移约束（θ_m^t - θ_m^r = ±π/2）。主流高效求解框架包括：1) 惩罚对偶分解（PDD）：引入辅助变量将耦合相移与主目标分离，外层更新拉格朗日乘子与惩罚因子，内层块坐标下降（BCD）获得近闭式元素级更新，复杂度远低于 SDR；2) 逐次凸逼近（SCA）与 Majorization-Minimization (MM)：构造二次代理上界直接得到每单元幅度与相移的闭式解；3) 黎曼流形优化（RCG）处理恒模约束；4) 针对大阵列多 STAR-RIS 无蜂窝网络，结合分式规划（FP）+ 逐元素坐标上升避免 O(M^3.5) 的高维 SDP 瓶颈。',
  },
  {
    id: 'card-ris-3',
    topicId: 'ris-starris',
    title: '双衰落效应（Double-Fading）、增益边界与部署位置权衡',
    category: '性能指标与权衡',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '无源 RIS/STAR-RIS 级联路径经历“发射端-表面”与“表面-用户”乘性双路径损耗（d_1^{-α} d_2^{-α}），当直达链路（AP-UE）很强时，小规模无源表面增益有限。物理上，RIS/STAR-RIS 必须部署在靠近 AP 侧或靠近用户簇侧（而非几何中点），并结合足够大的单元数 M（提供 O(M²) 阵列增益）或在直达链路严重遮挡（NLoS）场景下才能显现显著性能跃升。与常规半空间反射 RIS 相比，STAR-RIS 的核心优势在于同一物理孔径下灵活调配透射/反射两侧能量与相移自由度，但受限于耦合相移约束会相比理想独立相移存在轻微性能折损。',
  },
  {
    id: 'card-ris-4',
    topicId: 'ris-starris',
    title: 'RIS / STAR-RIS 辅助 Cell-Free 常见对比基线与仿真设置',
    category: '对比基线与仿真',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      'IEEE 审稿标准对比基线：1) 理想独立相移 STAR-RIS（上界）vs. 物理耦合相移 STAR-RIS（ES）vs. 模式切换 STAR-RIS（MS）vs. 时间切换（TS）；2) 同单元总数的两块背靠背常规 RIS（半数纯透射 + 半数纯反射，各 M/2 单元）验证 STAR-RIS 孔径共享增益；3) 随机相移 STAR-RIS（验证无源波束优化必要性）；4) 无 RIS 的纯 Cell-Free 系统（验证辅助表面净增益）；5) 离散量化相移（如 1-bit / 2-bit / 3-bit）评估硬件实现损失。仿真必须清楚给出直达链路与级联链路的独立路径损耗指数、莱斯 K 因子及 STAR-RIS 三维坐标。',
  },
  {
    id: 'card-ris-5',
    topicId: 'ris-starris',
    title: 'RIS / STAR-RIS 论文的 IEEE 审稿高频质疑点与规避指南',
    category: '审稿高频质疑',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '高频审稿质疑点：1) 忽略耦合相移约束——审稿人常引用 Xu et al. (2021) 要求说明或直接建模耦合相移，切勿把独立相移当成物理精确无源模型；2) 级联信道估计开销——多 AP × 多用户 × M 单元的级联信道维度极高，若假设完美瞬时 CSI，需坦诚说明或讨论基于统计 CSI（双时间尺度 Two-Timescale 设计，慢变相移 + 快变有源波束）以降低前传与导频开销；3) 直达链路故意设得过弱以人为夸大 RIS 增益——应说明实际遮挡场景依据并给出不同直达衰减下的敏感性曲线；4) 忽略互耦与单元方向图余弦衰减的远场近似边界。',
  },

  // ==================== MA (Movable Antennas) Subtopic (5 cards) ====================
  {
    id: 'card-ma-1',
    topicId: 'ma',
    title: '可移动天线（MA）场响应信道模型与物理约束数学约定',
    category: '系统模型',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '在远场平面波假设下，MA 在有限区域 C_t（如 1D 导轨 [0, A] 或 2D 区域 [-A/2, A/2]²，通常取 A = 2λ ~ 4λ）内移动不改变各多径分量的离开角/到达角（AoD/AoA）与路径幅度，仅改变传播相位差！设存在 L_t 条发射路径、L_r 条接收路径，第 n 根发射 MA 在位置 t_n 的发射场响应矢量为 g(t_n) = [e^{j 2π/λ · ρ_t,1(t_n)}, …, e^{j 2π/λ · ρ_t,Lt(t_n)}]^T，整体信道矩阵为 H(t, r) = F^H(r) Σ G(t)，其中 Σ 为路径响应矩阵（PRM）。位置优化必须严格满足：1) 区域边界约束 t_n ∈ C_t；2) 任意两阵元间防互耦最小间距约束 ||t_n - t_m||_2 ≥ D_min（通常 D_min = λ/2）。',
  },
  {
    id: 'card-ma-2',
    topicId: 'ma',
    title: 'MA 天线位置连续优化与离散栅格化主流算法（SCA / MM / PGD / 离散搜索）',
    category: '方法与算法',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      'MA 位置变量 t_n 嵌套在复指数 e^{j(2π/λ) ρ(t_n)} 中，导致目标函数高度非凸且多局部极值，叠加非凸最小间距约束 ||t_n - t_m||_2 ≥ D_min。主流求解策略分两派：1) **连续位置优化**：基于 Majorization-Minimization (MM) 构造关于 t_n 的二次凸代理函数（利用 Lipschitz 梯度上界 δ_n I）配合一阶泰勒线性化最小间距约束转化为序列 QP/SOCP，或采用投影梯度上升/下降（PGA/PGD）+ 多初值随机重启逃离局部最优；2) **离散栅格离散化（Discrete Sampling）**：将移动区域按步长 Δ = λ/8 ~ λ/20 离散为 Q 个候选格点，把连续非凸问题转化为稀疏选择或图搜索/动态规划/分支定界问题，更契合步进电机有限机械精度且可做全局初值引导连续精修。',
  },
  {
    id: 'card-ma-3',
    topicId: 'ma',
    title: 'MA 空间重构机理、移动区域尺寸与多径数的性能权衡',
    category: '性能指标与权衡',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      'MA 获得性能增益的物理本质在于主动将各阵元移动至多径相干叠加峰（增强期望信号）并同时将干扰用户投影至近似正交子空间（抑制多用户干扰与降低信道条件数）。增益高度依赖两大参数：1) **多径数量 L**：纯单径 LoS 下移动天线仅引入公共相位，单用户增益为零（但多用户下仍可改变阵列流形抑制干扰）；多径丰富（L ≥ 3~6）时空间驻波起伏剧烈，MA 增益显著提升；2) **归一化移动区域 A/λ**：随 A/λ 从 0 增至约 3λ–4λ 增益迅速攀升并逐渐趋于饱和（受限于相干峰值空间周期约 λ/2），继续扩大区域边际收益递减且增大硬件体积与移动时延。',
  },
  {
    id: 'card-ma-4',
    topicId: 'ma',
    title: 'Cell-Free MA 常见对比基线与关键仿真参数',
    category: '对比基线与仿真',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      'IEEE 审稿认可的核心对比基线：1) 传统固定位置天线阵列（Fixed-Position Antenna, FPA，阵元间距 λ/2）；2) 天线选择（Antenna Selection, AS，从同等物理孔径上密集排布的候选固定天线中选出 N 根，需公平对比总孔径与射频链数）；3) 随机位置 MA（验证位置优化算法有效性）；4) 仅发射端 MA / 仅接收端 MA / 收发双端 MA 对比；5) 离散步进 MA（如 Δ = λ/4, λ/8）vs. 理想连续 MA（验证机械步长鲁棒性）。仿真应给出多径数 L_t, L_r、角度分布、归一化区域尺寸 A/λ、最小间距 D_min = λ/2 以及算法收敛曲线。',
  },
  {
    id: 'card-ma-5',
    topicId: 'ma',
    title: 'MA 论文的 IEEE 审稿高频质疑点与审校清单',
    category: '审稿高频质疑',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '审稿人最常追问的问题：1) **场响应信道参数估计开销**——如何获知全移动区域内连续位置的 CSI（如 AoD/AoA 与 PRM）？建议明确采用压缩感知（CS / OMP）稀疏路径估计或基于少量测量位置的信道重建，并说明适用于准静态/低速慢衰落场景；2) **机械移动响应时延与功耗**——需明确指出基于慢变大尺度/准静态多径几何参数执行位置调整，而非逐毫秒快衰落追踪；3) **与更大孔径 FPA 的公平性**——审稿人常问“若 FPA 也拉大间距到 4λ 效果如何？”，建议补充不同间距 FPA 或 AS 基线对比；4) **多局部极值敏感性**——需说明初始化策略（如粗栅格扫描初值 + 连续精修）以确保算法稳定性。',
  },

  // ==================== FA (Fluid Antennas) Subtopic (5 cards) ====================
  {
    id: 'card-fa-1',
    topicId: 'fa',
    title: '流体天线（FA / FAS）高密度端口模型与空间相关信道建模',
    category: '系统模型',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '流体天线系统（Fluid Antenna System, FAS）在一维长度 Wλ 或二维面积 W_1λ × W_2λ 的预设孔径内提供 N 个高密度候选位置（端口，port），通过液态金属流控或可重构像素阵列（pixel-based RF switches）在极短时间内将单根或少量射频链切换至最优端口。由于相邻端口间距 Wλ/(N-1) 远小于 λ/2，端口信道向量 g = [g_1, …, g_N]^T 呈现强空间相关性：g ~ CN(0, σ² J)，在二维各向同性散射（Clarke/Jakes 模型）下相关矩阵元素为 J_{m,n} = J_0(2π · d_{m,n} / λ)，其中 J_0(·) 为第一类零阶贝塞尔函数。',
  },
  {
    id: 'card-fa-2',
    topicId: 'fa',
    title: 'FAS 端口选择、多端口联合优化与 FAMA 多址机制',
    category: '方法与算法',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '单用户单射频链 FAS 的最优策略即选择瞬时信道幅度最大的端口 n* = arg max_n |g_n|；多用户下行/上行流体天线多址接入（FAMA）则分为快切换（fast FAMA，逐符号跟踪瞬时干扰深零点）与慢切换（slow FAMA，在一个相干块内选择最大平均/瞬时 SINR 端口）。当拓展至 Cell-Free + MIMO-FAS 时，由于端口选择为大规模离散组合优化问题，主流方法包括：1) 基于空间相关矩阵主特征模态降维（Karhunen-Loève 展开）缩小有效搜索维度；2) 松弛连续化 + 惩罚函数 / 贪心序贯端口选择（Sequential Port Selection）；3) 结合贝叶斯优化或强化学习在仅观测少量端口 CSI 下完成低开销端口预测与选择。',
  },
  {
    id: 'card-fa-3',
    topicId: 'fa',
    title: '端口数 N、归一化孔径 W 与空间相关性饱和权衡',
    category: '性能指标与权衡',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      'FAS 的核心理论指标包括中断概率（Outage Probability）、有效分集阶数、遍历容量及多址复用增益（Multiplexing Gain）。物理上存在关键饱和规律：固定孔径 W 时，增加端口数 N 初期能显著降低中断概率并提升遍历速率，但当 N 增大到一定密度后受 Jakes 空间相关矩阵有效秩（近似与 2W + 1 成正比）限制，性能趋于饱和，不能无限获取独立分集；相反，适度增大孔径 W 才能真正拓展空间自由度上限。因此评估 FAS 时必须同时报告 (W, N) 参数对。',
  },
  {
    id: 'card-fa-4',
    topicId: 'fa',
    title: 'FA 与 MA 的核心异同及常见对比基线',
    category: '对比基线与仿真',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '审稿人常要求厘清 FA 与 MA 的区别：FA（尤其电子像素切换型 FAS）侧重有限紧凑孔径内高密度离散端口的微秒级快速切换与强空间相关统计性能分析（常用于小型终端 UE 侧）；MA 侧重连续/准连续机械位移重构多径场响应矩阵与大自由度联合波束优化（常用于基站/AP 或收发双端）。典型对比基线包括：1) 传统单固定天线（SISO）与多射频链 MRC/SC 接收机（展示单射频链 FAS 逼近甚至超越多天线 MRC 的潜力）；2) 固定端口均匀稀疏采样（如仅从 N 个端口中抽测少量锚点端口）；3) 不同孔径 W = 0.5, 1, 2, 4 与不同端口数 N = 10, 30, 50, 100 曲线对比。',
  },
  {
    id: 'card-fa-5',
    topicId: 'fa',
    title: 'FAS 论文的 IEEE 审稿高频质疑点与严谨建模建议',
    category: '审稿高频质疑',
    sourceLabel: GUIDE_SOURCE_LABEL,
    content:
      '高频审稿质疑点：1) **过度简化的单参考端口相关性近似**——早期文献为求闭式积分曾假设所有端口仅与第 1 端口等相关，容易高估分集增益；当前 IEEE TWC 审稿更认可精确全 Toeplitz 相关矩阵 J_{m,n} = J_0(2π d_{m,n}/λ) 或块对角精确特征值近似；2) **N 个端口的 CSI 获取开销**——单射频链不可能零开销同时测得 N=100 个端口的瞬时 CSI，需采用基于空间相关性的锚点端口插值（LMMSE / 压缩感知）并在仿真中计入训练开销；3) **切换速度与硬件损耗**——液态金属微流控毫秒级切换难以支撑逐符号 fast FAMA，若采用快切换需明确指向可重构像素天线/PIN 二极管电子切换实现。',
  },
];
