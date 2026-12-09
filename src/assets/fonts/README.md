# 字体

## MaShanZheng-stock.woff

- 用途：手机左侧「当前库存」纸板的果名与数量数字（#190，郭勇选定 A 稿：马善政毛笔字）。
- 来源：Google Fonts `ofl/mashanzheng/MaShanZheng-Regular.ttf`（Copyright 2018 The Ma Shan Zheng Project Authors），原文件 SHA-256 `6d2546bb189c732a8ca29af9e22457b152387d158aa459e4ac2ce1e51788b7fb`。
- 许可：SIL Open Font License 1.1，全文见同目录 `OFL.txt`；未声明保留字体名。
- 子集：只含 `src/ui/format.ts` 中 `FRUIT_NAMES` 的全部用字、「未知水果」和 0–9。新增水果名时需重新生成，`tests/rw-misc-190-stock-font.test.ts` 会检查覆盖。

```sh
python3 -m fontTools.subset MaShanZheng-Regular.ttf \
  --text="苹果橘子木瓜梨西瓜葡萄桃火龙果未知水果0123456789" \
  --flavor=woff --layout-features='*' --name-IDs='*' --notdef-outline \
  --output-file=MaShanZheng-stock.woff
```
