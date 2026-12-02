export const WALL_UV = `
vec2 coverUV(vec2 px){
  vec2 s = uRes / uScale; float sa = s.x/s.y, ia = uImg.x/uImg.y;
  vec2 uv = px / s;
  if (sa > ia) { float k = ia/sa; uv.y = uv.y*k + (1.-k)*.5; } else { float k = sa/ia; uv.x = uv.x*k + (1.-k)*.5; }
  return clamp(uv, .001, .999);
}`;
