// 호환 규칙 C1~C8 (SPEC §5). 순수 함수: DB·Express를 import하지 않는다.
// items = { CPU?: { part, quantity }, MB?: ..., RAM?: ..., GPU?: ..., PSU?: ..., CASE?: ... }

const CATEGORIES = ['CPU', 'MB', 'RAM', 'GPU', 'PSU', 'CASE'];
const KOREAN = { CPU: 'CPU', MB: '메인보드', RAM: '메모리', GPU: '그래픽카드', PSU: '파워', CASE: '케이스' };
const FORM_RANK = { ITX: 1, mATX: 2, ATX: 3 };

// C7 정수 연산: 소수 곱셈 오차 없이 경계값(같으면 통과)을 맞추려고 % 정수로 계산
export function requiredPower(cpuW, gpuW, cfg) {
  return Math.ceil(((cpuW + gpuW + cfg.POWER_OTHER_W) * cfg.POWER_MARGIN_PCT) / 100);
}

// 필요한 부품이 없으면 판정 불가(null)
const pending = (rule, title, needs) => ({
  rule, title, ok: null, message: `판정 불가: ${needs.map((c) => KOREAN[c]).join('·')} 필요`,
});
const result = (rule, title, ok, message) => ({ rule, title, ok, message });

export function checkCompatibility(items, cfg) {
  const { CPU, MB, RAM, GPU, PSU, CASE } = items;
  const results = [];

  // C1 6종 모두 존재
  const missing = CATEGORIES.filter((c) => !items[c]);
  results.push(result('C1', '필수 부품 6종', missing.length === 0,
    missing.length === 0 ? '6종 모두 담겨 있습니다' : `빠진 부품: ${missing.map((c) => KOREAN[c]).join(', ')}`));

  // C2 CPU 소켓 = 메인보드 소켓
  results.push(!CPU || !MB ? pending('C2', 'CPU·메인보드 소켓', ['CPU', 'MB'])
    : result('C2', 'CPU·메인보드 소켓', CPU.part.socket === MB.part.socket,
      `CPU는 ${CPU.part.socket}, 메인보드는 ${MB.part.socket}`));

  // C3 메모리 종류 일치
  results.push(!RAM || !MB ? pending('C3', '메모리 종류', ['RAM', 'MB'])
    : result('C3', '메모리 종류', RAM.part.memory_type === MB.part.memory_type,
      `메모리는 ${RAM.part.memory_type}, 메인보드는 ${MB.part.memory_type}`));

  // C4 메모리 장수 ≤ 슬롯 수 (같으면 통과)
  results.push(!RAM || !MB ? pending('C4', '메모리 슬롯 수', ['RAM', 'MB'])
    : result('C4', '메모리 슬롯 수', RAM.quantity <= MB.part.memory_slots,
      `메모리 ${RAM.quantity}장 / 슬롯 ${MB.part.memory_slots}개`));

  // C5 보드 크기 ≤ 케이스 최대 지원 크기 (같으면 통과)
  results.push(!MB || !CASE ? pending('C5', '보드·케이스 크기', ['MB', 'CASE'])
    : result('C5', '보드·케이스 크기', FORM_RANK[MB.part.form_factor] <= FORM_RANK[CASE.part.form_factor],
      `보드 ${MB.part.form_factor} / 케이스 최대 ${CASE.part.form_factor}`));

  // C6 그래픽카드 길이 ≤ 케이스 허용 길이 (같으면 통과)
  results.push(!GPU || !CASE ? pending('C6', '그래픽카드 길이', ['GPU', 'CASE'])
    : result('C6', '그래픽카드 길이', GPU.part.length_mm <= CASE.part.length_mm,
      `그래픽카드 ${GPU.part.length_mm}mm / 케이스 허용 ${CASE.part.length_mm}mm`));

  // C7 필요 전력 ≤ 파워 정격 (같으면 통과)
  if (!CPU || !GPU || !PSU) {
    results.push(pending('C7', '파워 용량', ['CPU', 'GPU', 'PSU']));
  } else {
    const need = requiredPower(CPU.part.power_w, GPU.part.power_w, cfg);
    results.push(result('C7', '파워 용량', need <= PSU.part.power_w,
      `필요 ${need}W = (${CPU.part.power_w} + ${GPU.part.power_w} + ${cfg.POWER_OTHER_W}) × ${cfg.POWER_MARGIN_PCT / 100} / 파워 ${PSU.part.power_w}W`));
  }

  // C8 판매 중지 부품 없음
  const inactive = CATEGORIES.filter((c) => items[c] && items[c].part.active === false);
  results.push(result('C8', '판매 중지 부품', inactive.length === 0,
    inactive.length === 0 ? '판매 중지 부품이 없습니다' : `판매 중지: ${inactive.map((c) => items[c].part.name).join(', ')}`));

  // BR-17 8개 전부 평가한 뒤, 전체 ok는 8개가 모두 true일 때만 (판정 불가도 막음)
  return { ok: results.every((r) => r.ok === true), results };
}
