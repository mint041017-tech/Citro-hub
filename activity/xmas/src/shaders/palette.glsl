layout(std140) uniform Palette {
  vec4 uPalette[17];
  vec4 SURFACE[13];
};
#define GOLD uPalette[0].rgb
#define CHAMPAGNE uPalette[1].rgb
#define IVORY uPalette[2].rgb
#define PLATINUM uPalette[3].rgb
#define SAPPHIRE uPalette[4].rgb
#define AURORA uPalette[5].rgb
#define ROSE uPalette[6].rgb
#define BLUSH uPalette[7].rgb
#define NEBULA uPalette[8].rgb
#define BAUBLE uPalette[9].rgb
#define BAUBLE_SOFT uPalette[10].rgb
#define BULB_A uPalette[11].rgb
#define BULB_B uPalette[12].rgb
#define NIGHT_LOW uPalette[13].rgb
#define NIGHT_HIGH uPalette[14].rgb
#define GRADE_LOW uPalette[15].rgb
#define GRADE_HIGH uPalette[16].rgb
