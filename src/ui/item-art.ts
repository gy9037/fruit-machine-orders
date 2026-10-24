// 物品本体图技术映射（#113 A 包）。只记几何元数据：原图像素尺寸与 alpha>32 外接框 [x0, y0, x1, y1]，不含图片。
// 资源 ID 固定为 item-body-<defId>，由 assets.ts 的 plan-art 扫描提供；仓库不附带位图，缺图时消费者走原生回退。
// 29 件新物品只有 ID 映射，尚无运行时目录；旧 7 件组件可经原生玩法获得。
// recycler（回收分拣器）不在表内：即使本地放了同名资源也不查询、不显示，保留原生图标。
// 外接框按来源语义为半开区间：x0/y0 含、x1/y1 不含，本体宽高 = x1 − x0、y1 − y0。品质不在此表：显示一律取物品实例的 quality。

export interface ItemBodyArt {
  /** 原图像素宽高。 */
  readonly px: readonly [number, number];
  /** 不透明本体外接框 [x0, y0, x1, y1]，原图像素坐标；x1/y1 为开区间端点。 */
  readonly bounds: readonly [number, number, number, number];
}

const ENTRIES: ReadonlyArray<readonly [string, ItemBodyArt]> = [
  // 新物品（尚无运行时目录）
  ['phillips_screwdriver', { px: [1024, 1536], bounds: [309, 32, 679, 1489] }],
  ['slotted_screwdriver', { px: [1024, 1536], bounds: [379, 16, 645, 1493] }],
  ['hex_key', { px: [1024, 1536], bounds: [257, 128, 951, 1434] }],
  ['needle_nose_pliers', { px: [1024, 1536], bounds: [85, 26, 966, 1511] }],
  ['diagonal_cutters', { px: [1024, 1536], bounds: [100, 50, 986, 1488] }],
  ['automatic_wire_stripper', { px: [1024, 1536], bounds: [73, 20, 968, 1508] }],
  ['ferrule_crimper', { px: [1024, 1536], bounds: [127, 38, 975, 1496] }],
  ['digital_multimeter', { px: [1148, 1371], bounds: [54, 58, 1109, 1291] }],
  ['lead_free_solder_wire', { px: [1536, 1024], bounds: [248, 73, 1321, 939] }],
  ['no_clean_flux', { px: [1024, 1536], bounds: [240, 51, 784, 1477] }],
  ['heat_shrink_tube', { px: [1536, 1024], bounds: [231, 183, 1341, 846] }],
  ['cable_tie', { px: [1536, 1024], bounds: [78, 43, 1465, 982] }],
  ['pvc_insulating_tape', { px: [1536, 1024], bounds: [214, 88, 1352, 932] }],
  ['braided_sleeve', { px: [1536, 1024], bounds: [63, 92, 1489, 902] }],
  ['stranded_hookup_wire', { px: [1536, 1024], bounds: [181, 104, 1389, 951] }],
  ['aluminium_electrolytic_capacitor', { px: [1024, 1536], bounds: [262, 102, 767, 1432] }],
  ['slotted_optical_sensor', { px: [1536, 1024], bounds: [141, 98, 1472, 924] }],
  ['glass_cartridge_fuse', { px: [1536, 1024], bounds: [189, 71, 1380, 945] }],
  ['enclosed_switching_psu', { px: [1536, 1024], bounds: [31, 141, 1511, 925] }],
  ['incremental_rotary_encoder', { px: [1536, 1024], bounds: [118, 55, 1451, 967] }],
  ['brushed_dc_gearmotor', { px: [1536, 1024], bounds: [44, 118, 1507, 865] }],
  ['rotary_solenoid', { px: [1536, 1024], bounds: [159, 114, 1467, 863] }],
  ['deep_groove_ball_bearing', { px: [1536, 1024], bounds: [348, 40, 1210, 957] }],
  ['shaft_coupling', { px: [1536, 1024], bounds: [153, 74, 1418, 931] }],
  ['timing_belt', { px: [1536, 1024], bounds: [61, 111, 1493, 902] }],
  ['timing_pulley', { px: [1536, 1024], bounds: [313, 27, 1204, 969] }],
  ['compartment_organizer', { px: [1536, 1024], bounds: [144, 35, 1435, 980] }],
  ['drawer_parts_cabinet', { px: [1312, 1199], bounds: [116, 58, 1227, 1130] }],
  ['toolbox', { px: [1536, 1024], bounds: [124, 106, 1442, 918] }],
  // 旧组件（现有配置）
  ['efficiency', { px: [1536, 1024], bounds: [115, 119, 1453, 882] }],
  ['bulk', { px: [1585, 992], bounds: [100, 122, 1499, 903] }],
  ['apple_focus', { px: [1585, 992], bounds: [150, 148, 1470, 841] }],
  ['watermelon_focus', { px: [1585, 992], bounds: [177, 139, 1463, 883] }],
  ['ledger', { px: [1585, 992], bounds: [352, 105, 1259, 914] }],
  ['bar_focus', { px: [1585, 992], bounds: [173, 170, 1502, 877] }],
  ['scanner', { px: [1585, 992], bounds: [260, 102, 1314, 892] }],
];

const BY_DEF = new Map(ENTRIES);

export const itemBodyId = (defId: string): string => `item-body-${defId}`;

/** 有本体图映射的物品定义；未映射（含 recycler、杂物 junk_*）返回 null。 */
export function itemBodyArt(defId: string): ItemBodyArt | null {
  return BY_DEF.get(defId) ?? null;
}

/** 已映射的 defId（测试与核对用）。 */
export const ITEM_BODY_DEF_IDS: readonly string[] = ENTRIES.map(([id]) => id);
