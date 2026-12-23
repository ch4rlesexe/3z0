-- PostgreSQL bootstrap for 3Z0 (mirrors MySQL init-database.js schema).
-- Booleans that the app compares to 0/1 use SMALLINT. JSON → JSONB.
-- Run via scripts/init-database-postgres.js (splits on --SPLIT--).

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  email VARCHAR(100) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  first_name VARCHAR(50),
  last_name VARCHAR(50),
  display_name VARCHAR(100),
  profile_picture VARCHAR(255),
  banner_image VARCHAR(255),
  bio TEXT,
  social_links JSONB,
  is_admin SMALLINT DEFAULT 0,
  is_verified SMALLINT DEFAULT 0,
  email_verified SMALLINT DEFAULT 0,
  verification_token VARCHAR(255),
  verification_token_hash VARCHAR(64),
  verification_token_expires TIMESTAMP NULL,
  reset_token VARCHAR(255),
  reset_token_expires TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  is_banned SMALLINT DEFAULT 0,
  is_deactivated SMALLINT DEFAULT 0,
  deactivated_at TIMESTAMP NULL,
  ban_reason TEXT,
  deactivation_reason TEXT,
  registration_ip VARCHAR(45),
  user_agent TEXT,
  last_login_at TIMESTAMP NULL,
  login_count INT DEFAULT 0,
  wall_locked SMALLINT DEFAULT 0,
  ban_expires_at TIMESTAMP NULL,
  deactivation_expires_at TIMESTAMP NULL,
  is_muted SMALLINT DEFAULT 0,
  mute_expires_at TIMESTAMP NULL,
  mute_reason VARCHAR(255) NULL,
  avatar VARCHAR(255),
  account_status VARCHAR(20) DEFAULT 'active',
  username_changed_at TIMESTAMP NULL,
  display_name_changed_at TIMESTAMP NULL,
  google_id VARCHAR(100) UNIQUE,
  github_id VARCHAR(100) UNIQUE,
  hide_followers SMALLINT NOT NULL DEFAULT 0,
  hide_following SMALLINT NOT NULL DEFAULT 0,
  is_contributor SMALLINT DEFAULT 0,
  token_version INT NOT NULL DEFAULT 0,
  totp_secret VARCHAR(128) NULL,
  totp_enabled SMALLINT NOT NULL DEFAULT 0,
  totp_enrolled_at TIMESTAMP NULL,
  totp_backup_codes JSONB NULL,
  failed_login_count INT NOT NULL DEFAULT 0,
  failed_login_reset_at TIMESTAMP NULL,
  locked_until TIMESTAMP NULL,
  newsletter_subscribed SMALLINT NOT NULL DEFAULT 0,
  is_archived SMALLINT NOT NULL DEFAULT 0,
  archived_username VARCHAR(50) NULL,
  archived_at TIMESTAMP NULL
)
--SPLIT--
CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT,
  color VARCHAR(7) DEFAULT '#6B7280',
  is_system_role SMALLINT DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS permissions (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT,
  category VARCHAR(50) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS role_inheritance (
  id SERIAL PRIMARY KEY,
  parent_role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  child_role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (parent_role_id, child_role_id)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS user_roles (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, role_id)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS role_permissions (
  id SERIAL PRIMARY KEY,
  role_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (role_id, permission_id)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS posts (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  slug VARCHAR(255) UNIQUE NOT NULL,
  content TEXT NOT NULL,
  excerpt TEXT,
  featured_image VARCHAR(255),
  author_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(32) DEFAULT 'draft',
  category VARCHAR(50) DEFAULT 'General',
  tags JSONB,
  comments_locked SMALLINT DEFAULT 0,
  staff_disabled SMALLINT NOT NULL DEFAULT 0,
  view_count INT DEFAULT 0,
  published_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS reactions (
  id SERIAL PRIMARY KEY,
  post_id INT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction_type VARCHAR(32) DEFAULT 'like',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (post_id, user_id, reaction_type)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS post_coauthors (
  id SERIAL PRIMARY KEY,
  post_id INT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(32) DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (post_id, user_id)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS comments (
  id SERIAL PRIMARY KEY,
  post_id INT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id INT REFERENCES comments(id) ON DELETE CASCADE,
  parent_comment_id INT REFERENCES comments(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  is_approved SMALLINT DEFAULT 1,
  is_hidden SMALLINT DEFAULT 0,
  upvote_count INT NOT NULL DEFAULT 0,
  downvote_count INT NOT NULL DEFAULT 0,
  reply_count INT NOT NULL DEFAULT 0,
  deleted_by_user_at TIMESTAMP NULL,
  deleted_by_moderator_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS comment_votes (
  comment_id INT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vote_type VARCHAR(8) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (comment_id, user_id)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS sessions (
  session_id VARCHAR(128) PRIMARY KEY,
  expires INT NOT NULL,
  data TEXT
)
--SPLIT--
CREATE TABLE IF NOT EXISTS wall_messages (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  parent_id INT REFERENCES wall_messages(id) ON DELETE CASCADE,
  is_approved SMALLINT DEFAULT 1,
  is_hidden SMALLINT DEFAULT 0,
  upvote_count INT NOT NULL DEFAULT 0,
  downvote_count INT NOT NULL DEFAULT 0,
  reply_count INT NOT NULL DEFAULT 0,
  deleted_by_user_at TIMESTAMP NULL,
  deleted_by_moderator_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS wall_message_votes (
  wall_message_id INT NOT NULL REFERENCES wall_messages(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vote_type VARCHAR(8) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (wall_message_id, user_id)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS user_session_time (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id VARCHAR(255) NOT NULL,
  start_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  end_time TIMESTAMP NULL,
  duration_seconds INT DEFAULT 0
)
--SPLIT--
CREATE TABLE IF NOT EXISTS post_analytics (
  id SERIAL PRIMARY KEY,
  post_id INT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  session_id VARCHAR(255),
  ip_address VARCHAR(45),
  user_agent TEXT,
  referrer VARCHAR(500),
  country VARCHAR(100),
  region VARCHAR(100),
  city VARCHAR(100),
  latitude DECIMAL(10, 8),
  longitude DECIMAL(11, 8),
  device_type VARCHAR(32) DEFAULT 'desktop',
  browser VARCHAR(100),
  os VARCHAR(100),
  screen_resolution VARCHAR(20),
  time_on_page INT DEFAULT 0,
  scroll_depth INT DEFAULT 0,
  engagement_score DECIMAL(5,2) DEFAULT 0,
  bounce SMALLINT DEFAULT 0,
  exit_page SMALLINT DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS page_views (
  id SERIAL PRIMARY KEY,
  page_url VARCHAR(500) NOT NULL,
  page_title VARCHAR(255),
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  session_id VARCHAR(255),
  ip_address VARCHAR(45),
  user_agent TEXT,
  referrer VARCHAR(500),
  country VARCHAR(100),
  region VARCHAR(100),
  city VARCHAR(100),
  latitude DECIMAL(10, 8),
  longitude DECIMAL(11, 8),
  device_type VARCHAR(32) DEFAULT 'desktop',
  browser VARCHAR(100),
  os VARCHAR(100),
  screen_resolution VARCHAR(20),
  time_on_page INT DEFAULT 0,
  scroll_depth INT DEFAULT 0,
  view_duration INT DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS post_view_dedup (
  id SERIAL PRIMARY KEY,
  post_id INT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  ip_hash VARCHAR(64) NOT NULL,
  user_agent_hash VARCHAR(64) NULL,
  view_date DATE NOT NULL DEFAULT CURRENT_DATE,
  viewed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (post_id, ip_hash, view_date)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS post_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS user_engagement (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  post_id INT REFERENCES posts(id) ON DELETE CASCADE,
  action_type VARCHAR(32) NOT NULL,
  action_data JSONB,
  ip_address VARCHAR(45),
  user_agent TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS geographic_analytics (
  id SERIAL PRIMARY KEY,
  country VARCHAR(100),
  region VARCHAR(100),
  city VARCHAR(100),
  latitude DECIMAL(10, 8),
  longitude DECIMAL(11, 8),
  total_views INT DEFAULT 0,
  unique_visitors INT DEFAULT 0,
  total_engagement INT DEFAULT 0,
  avg_session_duration INT DEFAULT 0,
  bounce_rate DECIMAL(5,2) DEFAULT 0,
  date DATE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS device_analytics (
  id SERIAL PRIMARY KEY,
  device_type VARCHAR(32) NOT NULL,
  browser VARCHAR(100),
  os VARCHAR(100),
  screen_resolution VARCHAR(20),
  total_views INT DEFAULT 0,
  unique_visitors INT DEFAULT 0,
  avg_session_duration INT DEFAULT 0,
  bounce_rate DECIMAL(5,2) DEFAULT 0,
  conversion_rate DECIMAL(5,2) DEFAULT 0,
  date DATE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS contributor_invite_codes (
  id SERIAL PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  max_uses INT NOT NULL DEFAULT 1,
  used_count INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMP NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  note VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS content_performance (
  id SERIAL PRIMARY KEY,
  post_id INT REFERENCES posts(id) ON DELETE CASCADE,
  category VARCHAR(100),
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  total_views INT DEFAULT 0,
  unique_views INT DEFAULT 0,
  total_likes INT DEFAULT 0,
  total_comments INT DEFAULT 0,
  total_shares INT DEFAULT 0,
  avg_time_on_page INT DEFAULT 0,
  scroll_depth_avg DECIMAL(5,2) DEFAULT 0,
  engagement_rate DECIMAL(5,2) DEFAULT 0,
  bounce_rate DECIMAL(5,2) DEFAULT 0,
  conversion_rate DECIMAL(5,2) DEFAULT 0,
  social_shares JSONB,
  top_referrers JSONB,
  geographic_distribution JSONB,
  device_distribution JSONB,
  date DATE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS real_time_analytics (
  id SERIAL PRIMARY KEY,
  metric_type VARCHAR(64) NOT NULL,
  metric_value INT DEFAULT 0,
  metric_data JSONB,
  timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS conversion_tracking (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  conversion_type VARCHAR(64) NOT NULL,
  conversion_value DECIMAL(10,2) DEFAULT 0,
  conversion_data JSONB,
  source VARCHAR(100),
  medium VARCHAR(100),
  campaign VARCHAR(100),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS ab_testing (
  id SERIAL PRIMARY KEY,
  test_name VARCHAR(255) NOT NULL,
  test_description TEXT,
  variant_a JSONB,
  variant_b JSONB,
  variant_c JSONB,
  variant_d JSONB,
  traffic_split JSONB,
  start_date TIMESTAMP NULL,
  end_date TIMESTAMP NULL,
  status VARCHAR(32) DEFAULT 'draft',
  winner_variant VARCHAR(10),
  confidence_level DECIMAL(5,2),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS ab_test_results (
  id SERIAL PRIMARY KEY,
  test_id INT REFERENCES ab_testing(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  variant VARCHAR(10),
  conversion_goal VARCHAR(100),
  conversion_value DECIMAL(10,2) DEFAULT 0,
  session_data JSONB,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS user_sessions (
  id SERIAL PRIMARY KEY,
  session_id VARCHAR(255) UNIQUE NOT NULL,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  ip_address VARCHAR(45),
  user_agent TEXT,
  country VARCHAR(100),
  region VARCHAR(100),
  city VARCHAR(100),
  device_type VARCHAR(32) DEFAULT 'desktop',
  browser VARCHAR(100),
  os VARCHAR(100),
  started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  ended_at TIMESTAMP NULL,
  duration INT DEFAULT 0,
  page_count INT DEFAULT 0
)
--SPLIT--
CREATE TABLE IF NOT EXISTS user_events (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  session_id VARCHAR(255) NOT NULL,
  event_type VARCHAR(100) NOT NULL,
  event_data JSONB,
  ip_address VARCHAR(45),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS search_queries (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  session_id VARCHAR(255) NOT NULL,
  query VARCHAR(500) NOT NULL,
  results_count INT DEFAULT 0,
  clicked_result SMALLINT DEFAULT 0,
  ip_address VARCHAR(45),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_user_id INT REFERENCES users(id) ON DELETE SET NULL,
  type VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  data JSONB,
  is_read SMALLINT DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS contact_requests (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  subject VARCHAR(500) NOT NULL,
  message TEXT NOT NULL,
  status VARCHAR(32) DEFAULT 'open',
  assigned_to INT REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMP NULL,
  thread_token VARCHAR(64) UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS contact_request_responses (
  id SERIAL PRIMARY KEY,
  contact_request_id INT NOT NULL REFERENCES contact_requests(id) ON DELETE CASCADE,
  responded_by INT REFERENCES users(id) ON DELETE SET NULL,
  is_from_requester SMALLINT NOT NULL DEFAULT 0,
  message TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS follows (
  id SERIAL PRIMARY KEY,
  follower_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  following_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_preferences JSONB DEFAULT '{"posts": true, "comments": true, "wall_posts": true}'::jsonb,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (follower_id, following_id)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS user_mutes (
  id SERIAL PRIMARY KEY,
  muter_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (muter_id, muted_id)
)
--SPLIT--
CREATE TABLE IF NOT EXISTS follow_activities (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_type VARCHAR(32) NOT NULL,
  activity_id INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS site_settings (
  id SERIAL PRIMARY KEY,
  "key" VARCHAR(100) NOT NULL UNIQUE,
  value TEXT,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS announcements (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  target_roles JSONB NULL,
  starts_at TIMESTAMP NULL,
  ends_at TIMESTAMP NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(50) NULL,
  entity_id VARCHAR(50) NULL,
  details JSONB NULL,
  ip_address VARCHAR(45) NULL,
  user_agent TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS staff_actions_log (
  id SERIAL PRIMARY KEY,
  staff_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action_type VARCHAR(50) NOT NULL,
  description TEXT NOT NULL,
  target_user_id INT REFERENCES users(id) ON DELETE SET NULL,
  target_id INT NULL,
  ip_address VARCHAR(45) NULL,
  user_agent TEXT NULL,
  reason TEXT NULL,
  duration_hours INT NULL,
  expires_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS punishment_history (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  admin_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action_type VARCHAR(64) NOT NULL,
  reason TEXT,
  duration_hours INT NULL,
  expires_at TIMESTAMP NULL,
  metadata JSONB NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE TABLE IF NOT EXISTS user_activity_log (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_type VARCHAR(80) NOT NULL,
  description TEXT,
  ip_address VARCHAR(45),
  user_agent TEXT,
  metadata JSONB NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_posts_author_created ON posts (author_id, created_at)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_posts_status_category ON posts (status, category)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_posts_status_published ON posts (status, published_at)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_comment_votes_type ON comment_votes (comment_id, vote_type)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_wall_msg_votes_type ON wall_message_votes (wall_message_id, vote_type)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_post_view_time ON post_view_dedup (post_id, viewed_at)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications (user_id, is_read)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications (created_at)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_contact_status ON contact_requests (status)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_contact_created ON contact_requests (created_at)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_follows_follower ON follows (follower_id)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_follows_following ON follows (following_id)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_rt_metric_ts ON real_time_analytics (metric_type, timestamp)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_user_activity_user ON user_activity_log (user_id)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_user_activity_type ON user_activity_log (activity_type)
--SPLIT--
CREATE INDEX IF NOT EXISTS idx_user_activity_created ON user_activity_log (created_at)
