// Shared mutable game context. Modules attach their public state here.
export const G = {
  time: 0,
  shake: 0,
  stats: { segsDestroyed: 0, collapsed: 0, glass: 0 },
  collMap: new Map(), // rapier collider handle -> entity code
};
// entity codes for collMap
export const CODE_VEH = 2000000;
export const CODE_PROP = 3000000;
export const CODE_GROUND = -1;

// collision groups (membership << 16 | filter)
export const GRP_WORLD = (0x0001 << 16) | 0xffff;
export const GRP_DEBRIS = (0x0002 << 16) | (0x0001 | 0x0002 | 0x0008 | 0x0010);
export const GRP_PLAYER = (0x0004 << 16) | (0x0001 | 0x0010);
export const GRP_GREN = (0x0008 << 16) | (0x0001 | 0x0002 | 0x0010);
export const GRP_VEH = (0x0010 << 16) | (0x0001 | 0x0002 | 0x0004 | 0x0008 | 0x0010);
export const GRP_RAY = (0xffff << 16) | (0x0001 | 0x0002 | 0x0010);

export const MAP_EXT = 700; // half-size of the rasterised ground mask, metres
