export type ComposerKeyInput = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
  composing?: boolean;
};

/**
 * 判断对话输入框按键是否应触发发送：
 * - 按 Enter（无 Shift/Ctrl/Alt/Meta 修饰键）触发发送；
 * - 按 Shift + Enter 正常换行；
 * - 严格兼容中文输入法（IME）：isComposing / composition 状态 / keyCode === 229 / Process 时不发送。
 */
export function shouldSubmitOnEnter(input: ComposerKeyInput): boolean {
  if (input.isComposing || input.composing || input.keyCode === 229 || input.key === 'Process') {
    return false;
  }
  if (input.key !== 'Enter') {
    return false;
  }
  if (input.shiftKey || input.ctrlKey || input.altKey || input.metaKey) {
    return false;
  }
  return true;
}
