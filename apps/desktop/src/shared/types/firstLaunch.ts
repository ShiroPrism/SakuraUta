/** `data/settings.json` 中的可选一次性路由标记。旧配置没有该字段时按已完成处理。 */
export interface FirstLaunchSettings {
  completed: boolean;
}
