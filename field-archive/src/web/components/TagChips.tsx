import { useUi } from '../lib/store';

interface Props {
  photoId: string;
  tags: string[];
  extra?: string[];
  max?: number;
  large?: boolean;
  onRemove?: (tag: string) => void;
  onPromote?: (tag: string) => void;
}

/** 다홍 태그 칩. 분석이 막 끝난 사진은 칩이 하나씩 차오른다 */
export function TagChips({ photoId, tags, extra = [], max, large, onRemove, onPromote }: Props) {
  const fill = useUi((s) => photoId in s.justDone);
  const all = [...tags.map((t) => ({ t, extra: false })), ...extra.map((t) => ({ t, extra: true }))];
  const shown = max ? all.slice(0, max) : all;
  const more = all.length - shown.length;
  return (
    <div className={`chips${fill ? ' fill' : ''}`}>
      {shown.map(({ t, extra: isExtra }) => (
        <span key={(isExtra ? 'x:' : 's:') + t} className={`chip${isExtra ? ' extra' : ''}${large ? ' lg' : ''}`} title={isExtra ? '단어장에 없는 보조 태그' : undefined}>
          {t}
          {isExtra && onPromote && (
            <button type="button" className="x" title="단어장에 넣기 (표준 태그로)" onClick={() => onPromote(t)}>
              +
            </button>
          )}
          {onRemove && (
            <button type="button" className="x" title={`'${t}' 빼기`} aria-label={`${t} 태그 빼기`} onClick={() => onRemove(t)}>
              ×
            </button>
          )}
        </span>
      ))}
      {more > 0 && <span className="chip ghost">+{more}</span>}
    </div>
  );
}
