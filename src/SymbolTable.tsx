import {Fragment, useState} from 'react';
import {CheckCircle2, ChevronRight, CircleDashed, Copy, Edit3, LocateFixed, Trash2} from 'lucide-react';
import type {MathSymbolItem, SymbolLocation} from '../server/symbols';
import {SymbolMath} from './SymbolMath';

const sources = {table: '符号表', manual: '手动', macro: '宏定义', prose: '正文'};
const translations = {original: '原文', model: '模型翻译', manual: '手动译文', local: '本地词库'};
const types = {scalar: '标量', matrix: '矩阵', vector: '向量', set: '集合', macro: '宏', operator: '算子', other: '其他'};

export function Meaning({meaning, meaningZh}: Pick<MathSymbolItem, 'meaning' | 'meaningZh'>) {
  return <>
    {meaningZh ? <strong><SymbolMath text={meaningZh} /></strong> : <span className="sym-missing">待翻译</span>}
    {meaning !== meaningZh && <span className="sym-original"><SymbolMath text={meaning} /></span>}
  </>;
}

export function LocationLink({loc, jump}: {loc: Pick<SymbolLocation, 'file' | 'line'>; jump: (file: string, line: number) => void}) {
  return <button className="rp-loc-btn" title={loc.file + ' 第 ' + loc.line + ' 行'}
    onClick={() => jump(loc.file, loc.line)}>{loc.file}:L{loc.line}</button>;
}

export function SymbolTable({items, maxCount, jump, edit, remove, notify}: {
  items: MathSymbolItem[];
  maxCount: number;
  jump: (file: string, line: number) => void;
  edit: (item: MathSymbolItem) => void;
  remove: (item: MathSymbolItem) => void;
  notify: (message: string) => void;
}) {
  const [expanded, setExpanded] = useState('');
  const copy = async (latex: string) => {
    try {
      await navigator.clipboard.writeText(latex);
      notify('已复制 LaTeX 符号');
    } catch {
      notify('剪贴板不可用，请选中源码手动复制。');
    }
  };
  return (
    <table className="sym-table" aria-label="项目数学符号表">
      <thead>
        <tr>
          <th scope="col" className="sym-symbol">符号</th>
          <th scope="col">中文释义 · 原文<span className="sym-compact"> / 维度</span></th>
          <th scope="col" className="sym-dimension">维度 / 取值</th>
          <th scope="col" className="sym-frequency">频次</th>
          <th scope="col" className="sym-status">状态</th>
          <th scope="col" className="sym-actions">操作</th>
        </tr>
      </thead>
      <tbody>
        {items.map(item => {
          const open = expanded === item.id;
          const location = item.firstFile && item.firstLine
            ? {file: item.firstFile, line: item.firstLine}
            : item.definitions[0] || item.references[0];
          const status = item.confirmed ? '已确认' : '待确认';
          const dim = item.dimension && <SymbolMath kind="dimension" text={item.dimension} />;
          return (
            <Fragment key={item.id}>
              <tr className={open ? 'is-expanded' : ''}>
                <th scope="row">
                  <button className="sym-expand" aria-expanded={open} aria-label={(open ? '收起 ' : '展开 ') + item.symbol}
                    title={open ? '收起详情' : '查看详情、源码与引用位置'} onClick={() => setExpanded(open ? '' : item.id)}>
                    <ChevronRight size={14} />
                    <span><SymbolMath kind="symbol" text={item.symbol} /></span>
                  </button>
                </th>
                <td className="sym-definition">
                  <Meaning {...item} />
                  {dim && <span className="sym-compact sym-value">{dim}</span>}
                </td>
                <td className="sym-dimension">{dim || <span className="sym-none">—</span>}</td>
                <td>
                  <div className="sym-meter" title={'出现 ' + item.occurrences + ' 次，项目最高 ' + maxCount + ' 次'}>
                    <span aria-hidden="true"><i style={{width: (item.occurrences / (maxCount || 1)) * 100 + '%'}} /></span>
                    {item.occurrences}
                  </div>
                </td>
                <td className="sym-state">
                  <span className={item.confirmed ? 'is-confirmed' : ''} title={status} aria-label={status}>
                    {item.confirmed ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />}
                    <span>{status}</span>
                  </span>
                  <small>{sources[item.source]}</small>
                </td>
                <td>
                  <div className="sym-tools">
                    <button aria-label={'定位 ' + item.symbol} disabled={!location}
                      title={location ? location.file + ' 第 ' + location.line + ' 行' : '暂无定位信息'}
                      onClick={() => location && jump(location.file, location.line)}><LocateFixed size={15} /></button>
                    <button aria-label={'编辑符号 ' + item.symbol} title="编辑符号与译文" onClick={() => edit(item)}><Edit3 size={14} /></button>
                    <button className="sym-delete" aria-label={'删除符号 ' + item.symbol} title="删除符号"
                      onClick={() => remove(item)}><Trash2 size={14} /></button>
                  </div>
                </td>
              </tr>
              {open && (
                <tr className="sym-detail">
                  <td colSpan={6}>
                    <div>
                      <div className="sym-detail-line">
                        <SymbolMath kind="symbol" text={item.symbol} />
                        <span>{types[item.category]} · {sources[item.source]} · {status}</span>
                        <span>{item.zhSource ? translations[item.zhSource] : '待翻译，可手动编辑'}</span>
                        <button className="rp-mini-btn danger" onClick={() => remove(item)}><Trash2 size={13} /> 删除</button>
                      </div>
                      <div className="sym-detail-line">
                        <code>{item.symbol}</code>
                        <button className="rp-mini-btn" onClick={() => void copy(item.symbol)}><Copy size={12} /> 复制 LaTeX</button>
                      </div>
                      {item.definitions.length > 0 && <div className="sym-detail-line">
                        定义 {item.definitions.map((loc, i) => <LocationLink key={i} loc={loc} jump={jump} />)}
                      </div>}
                      {item.references.length > 0 && <div className="sym-detail-line">
                        引用示例 {item.references.map((loc, i) => <LocationLink key={i} loc={loc} jump={jump} />)}
                      </div>}
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
