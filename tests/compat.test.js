// 단위 테스트: DB 없이 compat.js만.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkCompatibility, requiredPower } from '../src/compat.js';
import { loadConfig } from '../src/config.js';

const cfg = loadConfig({}); // 기타 100W, 여유율 130%

const part = (category, spec) => ({ category, name: `${category} 테스트`, active: true, ...spec });
const item = (category, spec, quantity = 1) => ({ part: part(category, spec), quantity });

// 모두 호환되는 기본 구성: 필요 전력 (65+115+100)×1.3 = 364W
function goodBuild(over = {}) {
  return {
    CPU: item('CPU', { socket: 'AM5', power_w: 65 }),
    MB: item('MB', { socket: 'AM5', memory_type: 'DDR5', memory_slots: 4, form_factor: 'mATX' }),
    RAM: item('RAM', { memory_type: 'DDR5' }, 2),
    GPU: item('GPU', { length_mm: 200, power_w: 115 }),
    PSU: item('PSU', { power_w: 500 }),
    CASE: item('CASE', { form_factor: 'mATX', length_mm: 300 }),
    ...over,
  };
}
const rule = (res, id) => res.results.find((r) => r.rule === id);

describe('호환 규칙 단위', () => {
  it('U1 C1: 6종 모두 있으면 통과, 빠지면 실패 + 빠진 부품 이름', () => {
    assert.equal(rule(checkCompatibility(goodBuild(), cfg), 'C1').ok, true);
    const { CASE, ...noCase } = goodBuild();
    const r = rule(checkCompatibility(noCase, cfg), 'C1');
    assert.equal(r.ok, false);
    assert.equal(r.message, '빠진 부품: 케이스');
  });

  it('U2 C2: 소켓 같으면 통과, 다르면 실패', () => {
    assert.equal(rule(checkCompatibility(goodBuild(), cfg), 'C2').ok, true);
    const r = rule(checkCompatibility(goodBuild({ CPU: item('CPU', { socket: 'LGA1700', power_w: 65 }) }), cfg), 'C2');
    assert.equal(r.ok, false);
    assert.equal(r.message, 'CPU는 LGA1700, 메인보드는 AM5');
  });

  it('U3 C3: 메모리 종류 같으면 통과, 다르면 실패', () => {
    assert.equal(rule(checkCompatibility(goodBuild(), cfg), 'C3').ok, true);
    const r = rule(checkCompatibility(goodBuild({ RAM: item('RAM', { memory_type: 'DDR4' }, 2) }), cfg), 'C3');
    assert.equal(r.ok, false);
    assert.equal(r.message, '메모리는 DDR4, 메인보드는 DDR5');
  });

  it('U4 C4: 장수 ≤ 슬롯, 경계(같으면 통과)', () => {
    const mb = (slots) => item('MB', { socket: 'AM5', memory_type: 'DDR5', memory_slots: slots, form_factor: 'mATX' });
    const ram = (n) => item('RAM', { memory_type: 'DDR5' }, n);
    assert.equal(rule(checkCompatibility(goodBuild({ MB: mb(2), RAM: ram(1) }), cfg), 'C4').ok, true);
    assert.equal(rule(checkCompatibility(goodBuild({ MB: mb(2), RAM: ram(2) }), cfg), 'C4').ok, true); // 경계
    const r = rule(checkCompatibility(goodBuild({ MB: mb(2), RAM: ram(4) }), cfg), 'C4');
    assert.equal(r.ok, false);
    assert.equal(r.message, '메모리 4장 / 슬롯 2개');
  });

  it('U5 C5: ITX < mATX < ATX, 같으면 통과', () => {
    const mb = (ff) => item('MB', { socket: 'AM5', memory_type: 'DDR5', memory_slots: 4, form_factor: ff });
    const cs = (ff) => item('CASE', { form_factor: ff, length_mm: 300 });
    const c5 = (m, c) => rule(checkCompatibility(goodBuild({ MB: mb(m), CASE: cs(c) }), cfg), 'C5');
    assert.equal(c5('ITX', 'ATX').ok, true);
    assert.equal(c5('mATX', 'mATX').ok, true); // 경계
    assert.equal(c5('ATX', 'ATX').ok, true); // 경계
    const r = c5('ATX', 'mATX');
    assert.equal(r.ok, false);
    assert.equal(r.message, '보드 ATX / 케이스 최대 mATX');
    assert.equal(c5('mATX', 'ITX').ok, false);
  });

  it('U6 C6: GPU 길이 ≤ 케이스 길이, 경계(같으면 통과)', () => {
    const gpu = (len) => item('GPU', { length_mm: len, power_w: 115 });
    const c6 = (len) => rule(checkCompatibility(goodBuild({ GPU: gpu(len) }), cfg), 'C6'); // 케이스 300mm
    assert.equal(c6(299).ok, true);
    assert.equal(c6(300).ok, true); // 경계
    const r = c6(301);
    assert.equal(r.ok, false);
    assert.equal(r.message, '그래픽카드 301mm / 케이스 허용 300mm');
  });

  it('U7 C7: 필요 전력 ≤ 정격, 경계(같으면 통과). 필요 520W', () => {
    const cpu = item('CPU', { socket: 'AM5', power_w: 100 });
    const gpu = item('GPU', { length_mm: 200, power_w: 200 }); // (100+200+100)×1.3 = 520
    const c7 = (w) => rule(checkCompatibility(goodBuild({ CPU: cpu, GPU: gpu, PSU: item('PSU', { power_w: w }) }), cfg), 'C7');
    assert.equal(c7(521).ok, true);
    assert.equal(c7(520).ok, true); // 경계
    const r = c7(519);
    assert.equal(r.ok, false);
    assert.match(r.message, /^필요 520W = \(100 \+ 200 \+ 100\) × 1\.3 \/ 파워 519W$/);
  });

  it('U8 C7: 필요 전력은 소수 올림 (정수 연산)', () => {
    assert.equal(requiredPower(58, 115, cfg), 355); // 273×1.3 = 354.9 → 355
    assert.equal(requiredPower(65, 115, cfg), 364); // 정확히 떨어짐
    const items = goodBuild({ CPU: item('CPU', { socket: 'AM5', power_w: 58 }), PSU: item('PSU', { power_w: 354 }) });
    assert.equal(rule(checkCompatibility(items, cfg), 'C7').ok, false); // 354.9를 내림하면 통과해 버림
    items.PSU = item('PSU', { power_w: 355 });
    assert.equal(rule(checkCompatibility(items, cfg), 'C7').ok, true);
  });

  it('U9 C8: 판매 중지 부품이 있으면 실패', () => {
    assert.equal(rule(checkCompatibility(goodBuild(), cfg), 'C8').ok, true);
    const off = { part: { ...part('GPU', { length_mm: 200, power_w: 115 }), name: 'GTX 1660 SUPER', active: false }, quantity: 1 };
    const r = rule(checkCompatibility(goodBuild({ GPU: off }), cfg), 'C8');
    assert.equal(r.ok, false);
    assert.equal(r.message, '판매 중지: GTX 1660 SUPER');
  });

  it('U10 부품이 모자라면 해당 규칙은 판정 불가(null)', () => {
    const res = checkCompatibility({ CPU: item('CPU', { socket: 'AM5', power_w: 65 }) }, cfg);
    assert.equal(rule(res, 'C1').ok, false);
    for (const id of ['C2', 'C3', 'C4', 'C5', 'C6', 'C7']) assert.equal(rule(res, id).ok, null, id);
    assert.equal(rule(res, 'C8').ok, true);
    assert.equal(rule(res, 'C2').message, '판정 불가: CPU·메인보드 필요');
  });

  it('U11 결과는 항상 8개, C1→C8 순서, 첫 실패에서 멈추지 않음 (BR-17)', () => {
    const empty = checkCompatibility({}, cfg);
    assert.deepEqual(empty.results.map((r) => r.rule), ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8']);
    // C2·C3 둘 다 실패하는 조합: 둘 다 false로 나와야 한다
    const bad = checkCompatibility(goodBuild({
      CPU: item('CPU', { socket: 'LGA1700', power_w: 65 }),
      RAM: item('RAM', { memory_type: 'DDR4' }, 2),
    }), cfg);
    assert.equal(bad.results.length, 8);
    assert.equal(rule(bad, 'C2').ok, false);
    assert.equal(rule(bad, 'C3').ok, false);
    assert.equal(rule(bad, 'C7').ok, true); // 앞에서 실패해도 뒤 규칙을 계속 평가
    for (const r of bad.results) assert.ok(r.title && r.message);
  });

  it('U12 전체 ok는 8개 모두 true일 때만 (판정 불가도 막음)', () => {
    assert.equal(checkCompatibility(goodBuild(), cfg).ok, true);
    assert.equal(checkCompatibility(goodBuild({ CPU: item('CPU', { socket: 'AM4', power_w: 65 }) }), cfg).ok, false); // false 포함
    const { CASE, ...noCase } = goodBuild();
    const res = checkCompatibility(noCase, cfg);
    assert.ok(res.results.some((r) => r.ok === null));
    assert.equal(res.ok, false); // null 포함
  });
});
