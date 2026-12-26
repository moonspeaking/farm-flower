// Грядки фермы: построение по правилам и покупкам, перестройка при set_ridges, посадка/уборка квестами.
// События самой грядки (клик, полив, сбор, гибель) приходят из RidgeEvents фермы.
import type { Container } from "pixi.js";
import { RidgeView, type RidgeEvents } from "./ridge";
import type { Place, Rules } from "./rules";
import type { Game, PlantSave } from "./state";

export class RidgeField {
  private builtKey = "";

  constructor(
    private readonly rules: Rules,
    private readonly game: Game,
    private readonly objects: Container,
    readonly ridges: RidgeView[],
    private readonly events: RidgeEvents,
    private readonly sortObjects: () => void,
  ) {}

  /** Начальные грядки (set_ridges может оставить только часть) и купленные. */
  build(): void {
    const { rules, game } = this;
    rules.ridges.slice(0, game.quests.ridgeCap ?? rules.ridges.length).forEach((p) => this.add(p));
    game.boughtRidges.forEach((i) => this.add(rules.ridges_for_sale[i]));
    this.builtKey = this.ridgeKey();
  }

  /** Новая грядка на ферме (стартовая или купленная). */
  add(place: Place): RidgeView {
    const r = new RidgeView(place, this.rules, this.game, this.events);
    this.ridges.push(r);
    this.objects.addChild(r);
    this.sortObjects();
    return r;
  }

  private ridgeKey(): string {
    return `${this.game.quests.ridgeCap ?? ""}|${this.game.boughtRidges.join(",")}`;
  }

  /** Квест (set_ridges) поменял число грядок — ферма перестраивается; растения остаются на грядках, что уцелели. */
  sync(): boolean {
    if (this.builtKey === this.ridgeKey()) return false;
    const saved = this.save();
    for (const r of this.ridges) r.destroy({ children: true });
    this.ridges.length = 0;
    this.build();
    this.restore(saved);
    return true;
  }

  /** Старые сохранения могли потерять выданные квестом отростки при засыхании. */
  restoreIdolBranches(): void {
    if (this.rules.location !== 5) return;
    const granted: Record<string, string> = {
      blue_branch_1: "treemark_3",
      green_branch_1: "treemark_4",
      red_branch_1: "treemark_5",
      yellow_branch_1: "treemark_6",
    };
    for (const ridge of this.ridges) {
      const name = ridge.place.veg;
      if (ridge.plant || !name || !granted[name] || !this.game.hasMark(granted[name])) continue;
      const root = this.rules.vegetations[name]?.degrade_to_vegetation;
      if (root && this.rules.vegetations[root]) ridge.setPlant(root);
    }
  }

  /** Восстановить растения по сохранённым слотам. */
  restore(saved: (PlantSave | null)[]): void {
    saved.forEach((p, i) => p && this.ridges[i]?.setPlant(p.name, p));
  }

  /** Состояние всех грядок для сохранения. */
  save(): (PlantSave | null)[] {
    return this.ridges.map((r) => r.savePlant());
  }

  /**
   * Действие квеста add_vegetation: растение name на первую свободную грядку.
   * set_ridges в том же наборе действий только запоминает новое число грядок; применяем его до посадки,
   * иначе растения сверх старого числа грядок теряются (loc4 exams: c2b/c3b/c4b/c5b).
   */
  addVegetation(name: string): boolean {
    this.sync();
    // ветка дерева-идола садится на свою особую грядку (та же ветка другого цвета — нет)
    const family = name.replace(/_\d+$/, "");
    const own = this.ridges.find((r) => r.place.plain && r.place.veg?.replace(/_\d+$/, "") === family);
    if (own && this.rules.vegetations[name]) {
      own.setPlant(name);
      return true;
    }
    const ridge = this.ridges.find((r) => !r.plant && !r.place.plain);
    if (!ridge || !this.rules.vegetations[name]) return false;
    ridge.setPlant(name);
    return true;
  }

  /** Действие квеста remove_vegetation: убрать все растения name. */
  removeVegetation(name: string): void {
    for (const r of this.ridges) if (r.plant?.name === name) r.clearPlant();
  }

  removeAll(): void {
    for (const r of this.ridges) if (!r.place.plain) r.clearPlant();
  }

  /** Условие квеста have_empty_ridge. */
  hasEmpty(): boolean {
    return this.ridges.some((r) => !r.plant && !r.place.plain);
  }

  count(name: string): number {
    return this.ridges.filter((r) => r.plant?.name === name).length;
  }
}
