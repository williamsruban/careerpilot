-- AlterTable
ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" DATETIME;
ALTER TABLE "User" ADD COLUMN "passwordHash" TEXT;

-- The single pre-tenancy user must exist before any row references it. On a
-- fresh production database the billing migration created User empty; on the
-- local database scripts/bootstrap-billing.ts already made this row.
INSERT OR IGNORE INTO "User" ("id", "email", "name", "role", "createdAt", "updatedAt")
VALUES ('owner', NULL, 'Owner', 'ADMIN', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Application" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "jobId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SAVED',
    "resumeVariantId" TEXT,
    "coverLetterMd" TEXT,
    "nextActionAt" DATETIME,
    "notes" TEXT,
    "appliedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Application_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Application_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "JobPosting" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Application_resumeVariantId_fkey" FOREIGN KEY ("resumeVariantId") REFERENCES "ResumeVariant" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Application" ("appliedAt", "coverLetterMd", "createdAt", "id", "jobId", "nextActionAt", "notes", "resumeVariantId", "status", "updatedAt") SELECT "appliedAt", "coverLetterMd", "createdAt", "id", "jobId", "nextActionAt", "notes", "resumeVariantId", "status", "updatedAt" FROM "Application";
DROP TABLE "Application";
ALTER TABLE "new_Application" RENAME TO "Application";
CREATE UNIQUE INDEX "Application_jobId_key" ON "Application"("jobId");
CREATE INDEX "Application_userId_status_idx" ON "Application"("userId", "status");
CREATE INDEX "Application_userId_nextActionAt_idx" ON "Application"("userId", "nextActionAt");
CREATE TABLE "new_AutofillRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "host" TEXT NOT NULL,
    "fieldMapJson" TEXT NOT NULL DEFAULT '{}',
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AutofillRule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_AutofillRule" ("enabled", "fieldMapJson", "host", "id", "updatedAt", "verified") SELECT "enabled", "fieldMapJson", "host", "id", "updatedAt", "verified" FROM "AutofillRule";
DROP TABLE "AutofillRule";
ALTER TABLE "new_AutofillRule" RENAME TO "AutofillRule";
CREATE INDEX "AutofillRule_userId_idx" ON "AutofillRule"("userId");
CREATE UNIQUE INDEX "AutofillRule_userId_host_key" ON "AutofillRule"("userId", "host");
CREATE TABLE "new_EventLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" TEXT NOT NULL,
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    CONSTRAINT "EventLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_EventLog" ("at", "detailJson", "id", "kind") SELECT "at", "detailJson", "id", "kind" FROM "EventLog";
DROP TABLE "EventLog";
ALTER TABLE "new_EventLog" RENAME TO "EventLog";
CREATE INDEX "EventLog_userId_at_idx" ON "EventLog"("userId", "at");
CREATE TABLE "new_JobPosting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "source" TEXT NOT NULL DEFAULT 'manual',
    "externalUrl" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "workMode" TEXT NOT NULL DEFAULT 'ONSITE',
    "roleFamily" TEXT,
    "descriptionMd" TEXT NOT NULL DEFAULT '',
    "salaryNote" TEXT,
    "postedAt" DATETIME,
    "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rawJson" TEXT,
    "embedding" BLOB,
    "embeddingModel" TEXT,
    CONSTRAINT "JobPosting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_JobPosting" ("capturedAt", "company", "dedupeKey", "descriptionMd", "embedding", "embeddingModel", "externalUrl", "id", "location", "postedAt", "rawJson", "roleFamily", "salaryNote", "source", "title", "workMode") SELECT "capturedAt", "company", "dedupeKey", "descriptionMd", "embedding", "embeddingModel", "externalUrl", "id", "location", "postedAt", "rawJson", "roleFamily", "salaryNote", "source", "title", "workMode" FROM "JobPosting";
DROP TABLE "JobPosting";
ALTER TABLE "new_JobPosting" RENAME TO "JobPosting";
CREATE INDEX "JobPosting_userId_roleFamily_idx" ON "JobPosting"("userId", "roleFamily");
CREATE INDEX "JobPosting_userId_capturedAt_idx" ON "JobPosting"("userId", "capturedAt");
CREATE UNIQUE INDEX "JobPosting_userId_dedupeKey_key" ON "JobPosting"("userId", "dedupeKey");
CREATE TABLE "new_MatchScore" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "jobId" TEXT NOT NULL,
    "searchProfileId" TEXT,
    "score" INTEGER NOT NULL,
    "scorer" TEXT NOT NULL DEFAULT 'DETERMINISTIC',
    "reasonsJson" TEXT NOT NULL DEFAULT '[]',
    "computedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MatchScore_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MatchScore_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "JobPosting" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MatchScore_searchProfileId_fkey" FOREIGN KEY ("searchProfileId") REFERENCES "SearchProfile" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_MatchScore" ("computedAt", "id", "jobId", "reasonsJson", "score", "scorer", "searchProfileId") SELECT "computedAt", "id", "jobId", "reasonsJson", "score", "scorer", "searchProfileId" FROM "MatchScore";
DROP TABLE "MatchScore";
ALTER TABLE "new_MatchScore" RENAME TO "MatchScore";
CREATE INDEX "MatchScore_userId_score_idx" ON "MatchScore"("userId", "score");
CREATE UNIQUE INDEX "MatchScore_jobId_searchProfileId_key" ON "MatchScore"("jobId", "searchProfileId");
CREATE TABLE "new_Profile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "fullName" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT 'Chennai',
    "headline" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "linksJson" TEXT NOT NULL DEFAULT '{}',
    "answersJson" TEXT NOT NULL DEFAULT '{}',
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Profile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Profile" ("answersJson", "city", "email", "fullName", "headline", "id", "linksJson", "phone", "summary", "updatedAt") SELECT "answersJson", "city", "email", "fullName", "headline", "id", "linksJson", "phone", "summary", "updatedAt" FROM "Profile";
DROP TABLE "Profile";
ALTER TABLE "new_Profile" RENAME TO "Profile";
CREATE UNIQUE INDEX "Profile_userId_key" ON "Profile"("userId");
CREATE INDEX "Profile_userId_idx" ON "Profile"("userId");
CREATE TABLE "new_ResumeVariant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "name" TEXT NOT NULL,
    "contentMd" TEXT NOT NULL,
    "tagsJson" TEXT NOT NULL DEFAULT '[]',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ResumeVariant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ResumeVariant" ("contentMd", "createdAt", "id", "isDefault", "name", "tagsJson") SELECT "contentMd", "createdAt", "id", "isDefault", "name", "tagsJson" FROM "ResumeVariant";
DROP TABLE "ResumeVariant";
ALTER TABLE "new_ResumeVariant" RENAME TO "ResumeVariant";
CREATE INDEX "ResumeVariant_userId_idx" ON "ResumeVariant"("userId");
CREATE TABLE "new_SearchProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "name" TEXT NOT NULL,
    "roleFamily" TEXT NOT NULL,
    "keywordsJson" TEXT NOT NULL DEFAULT '[]',
    "locationsJson" TEXT NOT NULL DEFAULT '[]',
    "minScore" INTEGER NOT NULL DEFAULT 45,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SearchProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_SearchProfile" ("active", "createdAt", "id", "keywordsJson", "locationsJson", "minScore", "name", "roleFamily") SELECT "active", "createdAt", "id", "keywordsJson", "locationsJson", "minScore", "name", "roleFamily" FROM "SearchProfile";
DROP TABLE "SearchProfile";
ALTER TABLE "new_SearchProfile" RENAME TO "SearchProfile";
CREATE INDEX "SearchProfile_userId_active_idx" ON "SearchProfile"("userId", "active");
CREATE TABLE "new_Setting" (
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    PRIMARY KEY ("userId", "key"),
    CONSTRAINT "Setting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Setting" ("userId", "key", "value") SELECT 'owner', "key", "value" FROM "Setting";
DROP TABLE "Setting";
ALTER TABLE "new_Setting" RENAME TO "Setting";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
