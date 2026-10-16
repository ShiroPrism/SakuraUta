/**
 * 网易云账号连接的跨层契约（Trellis `10-16-netease-account-login`）。
 *
 * main 侧服务组装这些形状，`/api/netease-auth/*` 原样返回，renderer（`useNeteaseAccount` /
 * `NeteaseAccountPanel`）消费同一份声明 —— 跨层契约只此一处。
 *
 * ⚠️ **任何字段都不含会话 cookie**（凭据只进 Main，见 design.md D2）。
 */

export interface NeteaseAccountProfile {
  uid: string;
  nickname: string;
  avatarUrl: string;
  /** 会员类型原值（11 = 黑胶 VIP；21 = 黑胶 SVIP；缺省/0 = 未开通）。映射在展示层。 */
  vipType?: number;
}

export type NeteaseSessionStatus = 'loggedOut' | 'loggedIn' | 'stale';

export interface NeteaseAuthStatusResponse {
  status: NeteaseSessionStatus;
  /** `persisted` = safeStorage 加密落盘；`memory` = 仅本次运行（加密不可用时不降级明文）。 */
  storage: 'persisted' | 'memory';
  profile: NeteaseAccountProfile | null;
  /** `stale` 的显式原因（用户可读）。 */
  detail?: string;
}

export interface NeteaseAuthQrResponse {
  key: string;
  /** 二维码 SVG（**由 main 生成**；renderer 只负责显示，不接触 codekey 内容之外的任何凭据）。 */
  svg: string;
}

export type NeteaseQrUiStatus = 'waiting' | 'scanned' | 'confirmed' | 'expired';

export interface NeteaseAuthQrStatusResponse {
  status: NeteaseQrUiStatus;
  profile?: NeteaseAccountProfile;
}

export interface NeteaseAccountPlaylist {
  id: string;
  name: string;
  coverUrl?: string;
  trackCount: number;
  /** true = 收藏的歌单（对齐平台 `subscribed`）。 */
  subscribed: boolean;
  /** 本地是否已导入（在线歌单页有同 `external_playlist_id` 的行）。 */
  imported: boolean;
  /** 已导入时对应 `remote_playlists.id`（面板据此走既有同步端点，歌词只补缺）。 */
  importedRowId?: number;
}

export interface NeteaseAuthPlaylistsResponse {
  playlists: NeteaseAccountPlaylist[];
  liked: { imported: boolean; importedRowId?: number };
}
