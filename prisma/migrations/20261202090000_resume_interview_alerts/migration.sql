-- AlterTable
ALTER TABLE "ResumeVariant" ADD COLUMN "sourceFilename" TEXT;
ALTER TABLE "ResumeVariant" ADD COLUMN "parsedJson" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "ResumeVariant" ADD COLUMN "updatedAt" DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00';

-- CreateTable
CREATE TABLE "ResumeTailoring" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "resumeVariantId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "contentMd" TEXT NOT NULL,
    "matchedJson" TEXT NOT NULL DEFAULT '[]',
    "gapsJson" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ResumeTailoring_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ResumeTailoring_resumeVariantId_fkey" FOREIGN KEY ("resumeVariantId") REFERENCES "ResumeVariant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ResumeTailoring_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "JobPosting" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "InterviewPack" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "jobId" TEXT,
    "roleFamily" TEXT,
    "questionsJson" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InterviewPack_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "InterviewPack_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "JobPosting" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "kind" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "href" TEXT,
    "advanced" BOOLEAN NOT NULL DEFAULT false,
    "dueAt" DATETIME,
    "readAt" DATETIME,
    "dismissedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Alert_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ResumeTailoring_userId_createdAt_idx" ON "ResumeTailoring"("userId", "createdAt");
CREATE INDEX "ResumeTailoring_resumeVariantId_jobId_idx" ON "ResumeTailoring"("resumeVariantId", "jobId");

-- CreateIndex
CREATE INDEX "InterviewPack_userId_createdAt_idx" ON "InterviewPack"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Alert_userId_dedupeKey_key" ON "Alert"("userId", "dedupeKey");
CREATE INDEX "Alert_userId_dismissedAt_readAt_idx" ON "Alert"("userId", "dismissedAt", "readAt");
