import {useState} from 'react';
import {ChevronDown, ChevronRight, Gauge, Hand, Sparkles, X} from 'lucide-react';

export type SkillLoadEntry = {
  id: string;
  handle: string;
  name: string;
  level: 'L2' | 'L3';
  tokens: number;
  trigger: 'manual-on' | 'auto-match' | 'tool' | 'reference';
  score?: number;
  matched?: string[];
};

export type SkillSkipEntry = {id: string; name: string; handle: string; reason: string};

export type SkillLoadReport = {
  mode: 'auto' | 'manual';
  l1Tokens: number;
  totalTokens: number;
  loaded: SkillLoadEntry[];
  skipped: SkillSkipEntry[];
  query: string;
  at: string;
};

const TRIGGER_LABEL: Record<SkillLoadEntry['trigger'], string> = {
  'manual-on': '手动强制启用',
  'auto-match': '自动匹配',
  tool: '模型调用 load_skill',
  reference: 'L3 参考资料',
};

/**
 * Per-turn transparency for progressive SKILL loading: which skills were pulled in,
 * why, and exactly how many tokens each one cost.
 */
export default function SkillLoadStrip({
  report,
  onDismiss,
  onOpenSkills,
}: {
  report: SkillLoadReport;
  onDismiss: () => void;
  onOpenSkills: () => void;
}) {
  const [open, setOpen] = useState(false);
  const loadedTokens = report.loaded.reduce((sum, e) => sum + e.tokens, 0);

  return (
    <div className={'skill-load-strip' + (report.loaded.length > 0 ? ' has-load' : '')}>
      <button
        type="button"
        className="sls-summary"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        {report.mode === 'auto' ? <Sparkles size={12} /> : <Hand size={12} />}
        <span className="sls-mode">{report.mode === 'auto' ? '自动匹配' : '手动模式'}</span>
        {report.loaded.length === 0 ? (
          <span className="sls-text">本轮未加载 SKILL 正文，仅 L1 目录 {report.l1Tokens} token</span>
        ) : (
          <span className="sls-text">
            本轮加载 {report.loaded.length} 个 SKILL（
            {report.loaded.map((e) => e.handle).join('、')}）
          </span>
        )}
        <span className="sls-tokens" title="L1 目录 + 已加载正文">
          <Gauge size={11} />
          {report.totalTokens.toLocaleString()} token
        </span>
      </button>
      <button type="button" className="sls-close" onClick={onDismiss} aria-label="关闭">
        <X size={12} />
      </button>

      {open && (
        <div className="sls-detail">
          <table>
            <thead>
              <tr>
                <th>层级</th>
                <th>SKILL</th>
                <th>加载原因</th>
                <th>Token</th>
              </tr>
            </thead>
            <tbody>
              <tr className="sls-l1">
                <td>L1</td>
                <td>全部 SKILL 目录（常驻）</td>
                <td>每轮常驻，触发式一句话描述</td>
                <td>{report.l1Tokens}</td>
              </tr>
              {report.loaded.map((e) => (
                <tr key={e.id}>
                  <td>{e.level}</td>
                  <td title={e.name}>{e.handle}</td>
                  <td>
                    {TRIGGER_LABEL[e.trigger]}
                    {e.score !== undefined && <em> · 匹配分 {e.score}</em>}
                    {e.matched && e.matched.length > 0 && (
                      <em className="sls-matched"> · 命中：{e.matched.slice(0, 4).join('、')}</em>
                    )}
                  </td>
                  <td>{e.tokens.toLocaleString()}</td>
                </tr>
              ))}
              {report.skipped.map((s) => (
                <tr key={s.id} className="sls-skipped">
                  <td>—</td>
                  <td title={s.name}>{s.handle}</td>
                  <td>未加载：{s.reason}</td>
                  <td>0</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>
                  合计（L1 {report.l1Tokens} + 正文 {loadedTokens.toLocaleString()}）
                </td>
                <td>{report.totalTokens.toLocaleString()}</td>
              </tr>
            </tfoot>
          </table>
          <div className="sls-foot">
            <span title={report.query}>
              匹配依据：{report.query ? `「${report.query}」` : '（空提问）'}
            </span>
            <button type="button" onClick={onOpenSkills}>
              管理 SKILL 加载策略
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
