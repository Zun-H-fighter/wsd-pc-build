-- PC 견적 커뮤니티 스키마 (SPEC §4). 시각은 UTC DATETIME(3).
CREATE TABLE IF NOT EXISTS users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(20)  NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  role          ENUM('USER','REVIEWER','ADMIN') NOT NULL DEFAULT 'USER',
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS parts (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  category     ENUM('CPU','MB','RAM','GPU','PSU','CASE') NOT NULL,
  name         VARCHAR(80)  NOT NULL,
  brand        VARCHAR(40)  NOT NULL,
  price        INT UNSIGNED NOT NULL,
  active       TINYINT(1)   NOT NULL DEFAULT 1,
  socket       VARCHAR(20)  NULL,
  memory_type  ENUM('DDR4','DDR5') NULL,
  memory_slots TINYINT UNSIGNED NULL,
  form_factor  ENUM('ITX','mATX','ATX') NULL,
  length_mm    SMALLINT UNSIGNED NULL,
  power_w      SMALLINT UNSIGNED NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_parts_cat (category, active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS builds (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  user_id       INT NOT NULL,
  title         VARCHAR(60) NOT NULL,
  status        ENUM('DRAFT','PUBLISHED','VERIFIED','HIDDEN') NOT NULL DEFAULT 'DRAFT',
  version       INT UNSIGNED NOT NULL DEFAULT 1,
  hidden_reason VARCHAR(200) NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_builds_status (status, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS build_parts (
  build_id INT NOT NULL,
  category ENUM('CPU','MB','RAM','GPU','PSU','CASE') NOT NULL,
  part_id  INT NOT NULL,
  quantity TINYINT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (build_id, category),
  FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE,
  FOREIGN KEY (part_id)  REFERENCES parts(id),
  CHECK (quantity BETWEEN 1 AND 8)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS reviews (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  build_id      INT NOT NULL,
  reviewer_id   INT NOT NULL,
  build_version INT UNSIGNED NOT NULL,
  verdict       ENUM('APPROVE','OBJECT') NOT NULL,
  comment       VARCHAR(300) NOT NULL DEFAULT '',
  valid         TINYINT(1) NOT NULL DEFAULT 1,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_review (build_id, reviewer_id, build_version),
  FOREIGN KEY (build_id)    REFERENCES builds(id),
  FOREIGN KEY (reviewer_id) REFERENCES users(id),
  INDEX idx_reviews_tally (build_id, build_version, valid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS build_history (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  build_id    INT NOT NULL,
  actor_id    INT NOT NULL,
  action      ENUM('CREATE','UPDATE_PARTS','PUBLISH','REVIEW','VERIFY','REVERT_TO_DRAFT','HIDE') NOT NULL,
  from_status ENUM('DRAFT','PUBLISHED','VERIFIED','HIDDEN') NULL,
  to_status   ENUM('DRAFT','PUBLISHED','VERIFIED','HIDDEN') NOT NULL,
  version     INT UNSIGNED NOT NULL,
  note        VARCHAR(300) NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_id) REFERENCES users(id),
  INDEX idx_history_build (build_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
