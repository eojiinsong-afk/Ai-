/** 블루룸 배경: 그라데이션 위에 도면 격자, 동심원, 입자 */
export function Room() {
  return (
    <div className="room" aria-hidden>
      <svg className="circles" viewBox="0 0 820 820">
        <g fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="1">
          {[80, 160, 240, 320, 400].map((r) => (
            <circle key={r} cx="410" cy="410" r={r} />
          ))}
          <line x1="410" y1="0" x2="410" y2="820" />
          <line x1="0" y1="410" x2="820" y2="410" />
        </g>
        <circle cx="410" cy="410" r="4" fill="#F23920" />
      </svg>
    </div>
  );
}
