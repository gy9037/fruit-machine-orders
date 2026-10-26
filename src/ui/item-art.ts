// #113：合流 A@4bb950 的稳定 ID / alpha>32 半开外接框。只含几何元数据，不含图片。
// 29 个目录物品与 7 个增强件；recycler 不在表内，即使同名图片存在也不查询。
export interface ItemBodyArt {
  readonly px: readonly [number, number];
  readonly bounds: readonly [number, number, number, number];
}

const ENTRIES: ReadonlyArray<readonly [string, ItemBodyArt]> = [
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
export const itemBodyArt = (defId: string): ItemBodyArt | null => BY_DEF.get(defId) ?? null;
export const ITEM_BODY_DEF_IDS: readonly string[] = ENTRIES.map(([id]) => id);
