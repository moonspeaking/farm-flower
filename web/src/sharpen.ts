// Лёгкое повышение резкости финального кадра (unsharp mask 3×3): исходные текстуры игры 800×600
// при растяжении на широкий экран/Retina размываются билинейной фильтрацией; фильтр возвращает чёткость
// краёв без «пиксельной» ступенчатости nearest-сэмплинга.
import { Filter, GlProgram, UniformGroup } from "pixi.js";

const VERT = `
precision highp float;
in vec2 aPosition;
out vec2 vTextureCoord;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;
void main(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  gl_Position = vec4(position, 0.0, 1.0);
  vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
}
`;

const FRAG = `
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform float uAmount;
void main(void) {
  vec2 d = uInputSize.zw;
  vec4 c = texture(uTexture, vTextureCoord);
  vec4 card = texture(uTexture, vTextureCoord + vec2(d.x, 0.0))
            + texture(uTexture, vTextureCoord - vec2(d.x, 0.0))
            + texture(uTexture, vTextureCoord + vec2(0.0, d.y))
            + texture(uTexture, vTextureCoord - vec2(0.0, d.y));
  vec4 diag = texture(uTexture, vTextureCoord + d)
            + texture(uTexture, vTextureCoord + vec2(d.x, -d.y))
            + texture(uTexture, vTextureCoord + vec2(-d.x, d.y))
            + texture(uTexture, vTextureCoord - d);
  vec3 blurred = (c.rgb * 4.0 + card.rgb * 2.0 + diag.rgb) / 16.0;
  vec3 rgb = c.rgb + (c.rgb - blurred) * uAmount;
  finalColor = vec4(clamp(rgb, 0.0, c.a), c.a);
}
`;

export function createSharpenFilter(amount = 0.75) {
  const filter = new Filter({
    glProgram: GlProgram.from({ vertex: VERT, fragment: FRAG, name: "sharpen-filter" }),
    resolution: "inherit",
    resources: {
      sharpenUniforms: new UniformGroup({
        uAmount: { value: amount, type: "f32" },
      }),
    },
  });
  return filter;
}
