// Общие элементы экранов.
import { Graphics } from "pixi.js";
import { H, W } from "../ui";


export function shade(onTap?: () => void) {
  const s = new Graphics().rect(0, 0, W, H).fill({ color: 0x000000, alpha: 0.45 });
  s.eventMode = "static";
  if (onTap) s.on("pointertap", onTap);
  return s;
}

