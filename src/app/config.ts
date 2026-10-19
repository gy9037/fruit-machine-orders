// 读取打包进构建产物的配置并校验；失败时由调用方阻止启动。

import rawConfig from '../../config/m1.config.json';
import { validateConfig } from '../domain';
import type { ConfigLoadResult } from '../domain';

export function loadBundledConfig(): ConfigLoadResult {
  return validateConfig(rawConfig);
}
