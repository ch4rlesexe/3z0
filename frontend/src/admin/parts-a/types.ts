/** Row shapes from routes/admin.js, as loosely as the API sends them. */

export interface RoleRef {
  id: number;
  name: string;
  color?: string | null;
  is_system_role?: unknown;
  description?: string | null;
}

export interface Role extends RoleRef {
  user_count?: number | string;
}

export interface AdminUser {
  id: number;
  username: string;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  display_name?: string | null;
  bio?: string | null;
  website?: string | null;
  location?: string | null;
  profile_picture?: string | null;
  created_at?: string;
  is_admin?: unknown;
  is_banned?: unknown;
  ban_reason?: string | null;
  ban_expires_at?: string | null;
  is_deactivated?: unknown;
  deactivation_reason?: string | null;
  is_archived?: unknown;
  archived_username?: string | null;
  is_muted?: unknown;
  mute_expires_at?: string | null;
  mute_reason?: string | null;
  is_verified?: unknown;
  email_verified?: unknown;
  wall_locked?: unknown;
  totp_enabled?: boolean;
  admin_mfa_disable_pending?: boolean;
  post_count?: number | string;
  follower_count?: number | string;
  following_count?: number | string;
  roles?: RoleRef[];
}

export interface Punishment {
  id: number;
  user_id: number;
  admin_id?: number | null;
  action_type: string;
  reason?: string | null;
  duration_hours?: number | string | null;
  expires_at?: string | null;
  metadata?: unknown;
  created_at: string;
  admin_username?: string | null;
  admin_display_name?: string | null;
  user_username?: string | null;
  user_display_name?: string | null;
}

export interface StaffAction {
  id: number;
  staff_id?: number | null;
  action_type: string;
  description?: string | null;
  target_user_id?: number | null;
  target_id?: number | null;
  reason?: string | null;
  duration_hours?: number | string | null;
  expires_at?: string | null;
  created_at: string;
  staff_username?: string | null;
  staff_display_name?: string | null;
  target_username?: string | null;
  target_display_name?: string | null;
}

export interface AdminComment {
  id: number;
  post_id: number;
  user_id: number | null;
  parent_id?: number | null;
  content: string;
  created_at: string;
  is_approved?: unknown;
  is_hidden?: unknown;
  deleted_by_user_at?: string | null;
  deleted_by_moderator_at?: string | null;
  username?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  profile_picture?: string | null;
  post_title?: string | null;
  post_slug?: string | null;
  reply_count?: number | string;
}
