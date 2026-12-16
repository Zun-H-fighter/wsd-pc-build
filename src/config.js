// 업무 숫자. 환경변수가 비어 있거나 숫자가 아니면 기본값.
function intOr(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function loadConfig(env = process.env) {
  return {
    REQUIRED_APPROVALS: intOr(env.REQUIRED_APPROVALS, 2), // BR-09
    POWER_OTHER_W: intOr(env.POWER_OTHER_W, 100), // C7 기타 부품 전력
    POWER_MARGIN_PCT: intOr(env.POWER_MARGIN_PCT, 130), // C7 여유율(정수 %)
    PAGE_SIZE: 20,
  };
}
