-- Add username_changed_at and display_name_changed_at columns to users table
-- This allows tracking when users last changed their username (4 week limit) 
-- and display name (2 week limit)

ALTER TABLE users
ADD COLUMN IF NOT EXISTS username_changed_at DATETIME NULL AFTER updated_at,
ADD COLUMN IF NOT EXISTS display_name_changed_at DATETIME NULL AFTER username_changed_at;

-- Update existing records that might have never changed their username/display_name
-- This ensures the limit check works correctly for first-time changes
UPDATE users SET username_changed_at = created_at WHERE username_changed_at IS NULL;
UPDATE users SET display_name_changed_at = created_at WHERE display_name_changed_at IS NULL;





