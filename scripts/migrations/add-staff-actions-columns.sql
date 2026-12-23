-- Add reason and duration columns to staff_actions_log table
ALTER TABLE staff_actions_log 
ADD COLUMN IF NOT EXISTS reason VARCHAR(500) NULL AFTER description,
ADD COLUMN IF NOT EXISTS duration_hours INT NULL AFTER reason,
ADD COLUMN IF NOT EXISTS expires_at DATETIME NULL AFTER duration_hours;





