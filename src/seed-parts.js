// 시연용 가상 부품 38건 (CPU 8, MB 8, RAM 4, GPU 7, PSU 6, CASE 5). GPU 1건은 판매 중지.
// 비호환 조합(소켓·DDR 불일치, 긴 GPU, 파워 부족)을 시연할 수 있게 섞어 둔다.
const cpu = (name, brand, price, socket, power_w) => ({ category: 'CPU', name, brand, price, socket, power_w });
const mb = (name, brand, price, socket, memory_type, memory_slots, form_factor) =>
  ({ category: 'MB', name, brand, price, socket, memory_type, memory_slots, form_factor });
const ram = (name, brand, price, memory_type) => ({ category: 'RAM', name, brand, price, memory_type });
const gpu = (name, brand, price, length_mm, power_w, active = 1) =>
  ({ category: 'GPU', name, brand, price, length_mm, power_w, active });
const psu = (name, brand, price, power_w) => ({ category: 'PSU', name, brand, price, power_w });
const pcCase = (name, brand, price, form_factor, length_mm) =>
  ({ category: 'CASE', name, brand, price, form_factor, length_mm });

export const SEED_PARTS = [
  cpu('Ryzen 5 7600', 'AMD', 259000, 'AM5', 65),
  cpu('Ryzen 7 7800X3D', 'AMD', 489000, 'AM5', 120),
  cpu('Ryzen 5 5600', 'AMD', 149000, 'AM4', 65),
  cpu('Ryzen 7 5800X3D', 'AMD', 379000, 'AM4', 105),
  cpu('Core i3-12100F', 'Intel', 119000, 'LGA1700', 58),
  cpu('Core i5-13400F', 'Intel', 219000, 'LGA1700', 65),
  cpu('Core i5-13600K', 'Intel', 359000, 'LGA1700', 125),
  cpu('Core i7-13700K', 'Intel', 499000, 'LGA1700', 125),

  mb('PRIME B650M-A', 'ASUS', 169000, 'AM5', 'DDR5', 4, 'mATX'),
  mb('MAG X670E TOMAHAWK', 'MSI', 389000, 'AM5', 'DDR5', 4, 'ATX'),
  mb('B550M DS3H', 'Gigabyte', 119000, 'AM4', 'DDR4', 4, 'mATX'),
  mb('B550 Phantom Gaming-ITX', 'ASRock', 189000, 'AM4', 'DDR4', 2, 'ITX'),
  mb('PRO B760M-P DDR4', 'MSI', 139000, 'LGA1700', 'DDR4', 4, 'mATX'),
  mb('PRIME B760M-A D5', 'ASUS', 159000, 'LGA1700', 'DDR5', 4, 'mATX'),
  mb('Z790 AORUS ELITE', 'Gigabyte', 329000, 'LGA1700', 'DDR5', 4, 'ATX'),
  mb('PRIME H610I-PLUS D4', 'ASUS', 149000, 'LGA1700', 'DDR4', 2, 'ITX'),

  ram('DDR4 3200 16GB', 'Samsung', 39000, 'DDR4'),
  ram('DDR4 3200 32GB', 'Crucial', 69000, 'DDR4'),
  ram('DDR5 5600 16GB', 'Samsung', 59000, 'DDR5'),
  ram('DDR5 6000 32GB', 'G.Skill', 119000, 'DDR5'),

  gpu('GTX 1660 SUPER', 'Gigabyte', 229000, 232, 125, 0), // 판매 중지 (C8 시연)
  gpu('RTX 3060 12GB', 'ASUS', 399000, 242, 170),
  gpu('RTX 4060 Ventus 2X', 'MSI', 389000, 199, 115),
  gpu('RTX 4060 Ti', 'Gigabyte', 549000, 281, 160),
  gpu('RX 7800 XT Nitro+', 'Sapphire', 679000, 340, 263),
  gpu('RTX 4070 SUPER', 'ASUS', 899000, 301, 220),
  gpu('RTX 4080 SUPER TUF', 'ASUS', 1799000, 348, 320),

  psu('500W 80+ Bronze', 'Micronics', 59000, 500),
  psu('600W 80+ Bronze', 'Micronics', 69000, 600),
  psu('SFX 450W 80+ Gold', 'Corsair', 89000, 450),
  psu('750W 80+ Gold', 'Seasonic', 119000, 750),
  psu('850W 80+ Gold', 'Seasonic', 159000, 850),
  psu('1000W 80+ Platinum', 'Corsair', 239000, 1000),

  pcCase('NR200', 'Cooler Master', 99000, 'ITX', 330),
  pcCase('M2 mATX', 'Zalman', 49000, 'mATX', 295),
  pcCase('DLM21 MESH', 'darkFlash', 59000, 'mATX', 330),
  pcCase('LANCOOL 215', 'Lian Li', 99000, 'ATX', 370),
  pcCase('Torrent', 'Fractal Design', 239000, 'ATX', 423),
];
