/** 一朵烟花，由 scene/shells.js 每帧算好。kind：0 牡丹 1 金柳 2 爱心 3 星 4 带环的球 5 江面喷花；age 是炸开后的秒数，升空时为负；blaze 是整朵此刻有多亮 */
struct Shell {
  vec2 at;
  float age;
  float life;
  float size;
  float kind;
  float seed;
  float side;
  vec3 hue;
  float blaze;
  vec3 heart;
  float index;
};

layout(std140) uniform Shells {
  Shell SHELL[SHELLS];
};
