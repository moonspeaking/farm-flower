// Автомат статуи фермы без Pixi: покой → активность → покой; нажатие в активности → действие.
// exe: общий класс 0x4fb590, сова 0x5002f0, нажатие 0x4fcad0 / 0x501580.
import { rand, type StatueLevel } from "./rules";
import type { Random } from "./rng";

export type StatueState = "stand" | "active" | "action";

export class StatueModel {
  state: StatueState = "stand";
  /** Доля оставшейся активности на момент нажатия (сова считает по ней опыт). */
  leftAtTap = 0;
  /** Таймер состояния и длина текущей активности (у совы +0x44 и +0x50, у остальных +0x68). */
  private timer = 0;
  private activeTotal = 1;
  private lv: StatueLevel | null = null;

  constructor(private readonly isOwl: boolean, private readonly random: Random) {}

  get level(): StatueLevel | null {
    return this.lv;
  }

  get active(): boolean {
    return this.state === "active";
  }

  /** Уровень статуи (null — статуи нет); новый уровень начинает с покоя на rand(min_stand..max_stand). */
  setLevel(level: StatueLevel | null): void {
    this.lv = level;
    if (!level) return;
    this.toStand();
  }

  private toStand(): void {
    const lv = this.lv;
    if (!lv) return;
    this.state = "stand";
    this.timer = rand(lv.stand[0], lv.stand[1], this.random);
  }

  /**
   * Кадр: покой → активна на rand(min_active..max_active) → покой. После нажатия («action») сова ждёт конца
   * анимации (play_time); у остальных статуй проверка конца анимации обратная — в покой на следующем кадре.
   * Возвращает текущее состояние (вьюха меняет картинку при его смене).
   */
  update(dt: number): StatueState {
    if (!this.lv) return this.state;
    this.timer -= dt;
    if (this.state === "stand" && this.timer <= 0) {
      this.state = "active";
      this.timer = this.activeTotal = rand(this.lv.active[0], this.lv.active[1], this.random);
    } else if (this.state === "active" && this.timer <= 0) {
      this.toStand();
    } else if (this.state === "action" && (!this.isOwl || this.timer <= 0)) {
      this.toStand();
    }
    return this.state;
  }

  /** Нажатие: только в активности — анимация «action». true — эффект срабатывает. */
  tap(): boolean {
    if (!this.lv || this.state !== "active") return false;
    this.leftAtTap = Math.max(0, this.timer) / this.activeTotal;
    this.state = "action";
    this.timer = this.lv.action_time;
    return true;
  }
}
