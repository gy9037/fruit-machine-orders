/** 用本机日历日期，不用 UTC 日期；可传入日期以验证跨日与时区边界。 */
export function localDate(date = new Date()): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
