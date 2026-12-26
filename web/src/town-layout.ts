// Раскладка персонажей города без Pixi: стартовые x из XML раздвигаются, чтобы фигуры не стояли друг на друге,
// а ряд не выходил за экран (screen_width = 800, зазор 0.75 ширины соседа).
export interface PersonPlace {
  x: number;
  width: number;
}

export function layoutPeople(people: readonly PersonPlace[], screenWidth = 800, gap = 0.75): number[] {
  const order = people.map((p, i) => ({ x: p.x, width: p.width, index: i })).sort((a, b) => a.x - b.x);
  let edge = 0;
  for (const p of order) {
    p.x = Math.max(p.x, edge);
    edge = p.x + p.width * gap;
  }
  // справа за экран выходить нельзя: сдвигаем ряд влево (каждый не правее, чем следующий минус свой отступ)
  for (let k = order.length - 1; k >= 0; k--) {
    const p = order[k];
    const max = k === order.length - 1 ? screenWidth - p.width : order[k + 1].x - p.width * gap;
    p.x = Math.min(p.x, max);
  }
  const out = Array.from({ length: people.length }, () => 0);
  for (const p of order) out[p.index] = Math.max(0, p.x);
  return out;
}
