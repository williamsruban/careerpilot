-- CreateTable
CREATE TABLE "ResumeFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "resumeVariantId" TEXT NOT NULL,
    "bytes" BLOB NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ResumeFile_resumeVariantId_fkey" FOREIGN KEY ("resumeVariantId") REFERENCES "ResumeVariant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ResumeSkill" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "resumeVariantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'parsed',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ResumeSkill_resumeVariantId_fkey" FOREIGN KEY ("resumeVariantId") REFERENCES "ResumeVariant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PlanVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "planId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "entitlementsJson" TEXT NOT NULL DEFAULT '{}',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlanVersion_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SubscriptionEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscriptionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SubscriptionEvent_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SubscriptionEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "JobPermission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "granteeId" TEXT NOT NULL,
    "grantedById" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "JobPermission_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "JobPosting" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "JobPermission_granteeId_fkey" FOREIGN KEY ("granteeId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "JobAccessRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "message" TEXT,
    "decidedById" TEXT,
    "decidedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "JobAccessRequest_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "JobPosting" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "JobAccessRequest_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "JobActivity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "actorId" TEXT,
    "kind" TEXT NOT NULL,
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "JobActivity_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "JobPosting" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "JobActivity_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "href" TEXT,
    "dedupeKey" TEXT,
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_CheckoutOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "providerOrderId" TEXT NOT NULL,
    "receipt" TEXT NOT NULL,
    "planKey" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "planVersionId" TEXT,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "paymentId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CheckoutOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CheckoutOrder_planVersionId_fkey" FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_CheckoutOrder" ("amount", "createdAt", "currency", "id", "interval", "paymentId", "planKey", "provider", "providerOrderId", "receipt", "status", "updatedAt", "userId") SELECT "amount", "createdAt", "currency", "id", "interval", "paymentId", "planKey", "provider", "providerOrderId", "receipt", "status", "updatedAt", "userId" FROM "CheckoutOrder";
DROP TABLE "CheckoutOrder";
ALTER TABLE "new_CheckoutOrder" RENAME TO "CheckoutOrder";
CREATE UNIQUE INDEX "CheckoutOrder_providerOrderId_key" ON "CheckoutOrder"("providerOrderId");
CREATE UNIQUE INDEX "CheckoutOrder_receipt_key" ON "CheckoutOrder"("receipt");
CREATE INDEX "CheckoutOrder_userId_status_idx" ON "CheckoutOrder"("userId", "status");
CREATE INDEX "CheckoutOrder_status_createdAt_idx" ON "CheckoutOrder"("status", "createdAt");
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
    "visibility" TEXT NOT NULL DEFAULT 'PRIVATE',
    "origin" TEXT NOT NULL DEFAULT 'USER',
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "moderationStatus" TEXT NOT NULL DEFAULT 'APPROVED',
    "createdByAdminId" TEXT,
    "sharedFromJobId" TEXT,
    CONSTRAINT "JobPosting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_JobPosting" ("capturedAt", "company", "dedupeKey", "descriptionMd", "embedding", "embeddingModel", "externalUrl", "id", "location", "postedAt", "rawJson", "roleFamily", "salaryNote", "source", "title", "userId", "workMode") SELECT "capturedAt", "company", "dedupeKey", "descriptionMd", "embedding", "embeddingModel", "externalUrl", "id", "location", "postedAt", "rawJson", "roleFamily", "salaryNote", "source", "title", "userId", "workMode" FROM "JobPosting";
DROP TABLE "JobPosting";
ALTER TABLE "new_JobPosting" RENAME TO "JobPosting";
CREATE INDEX "JobPosting_userId_roleFamily_idx" ON "JobPosting"("userId", "roleFamily");
CREATE INDEX "JobPosting_userId_capturedAt_idx" ON "JobPosting"("userId", "capturedAt");
CREATE INDEX "JobPosting_visibility_moderationStatus_idx" ON "JobPosting"("visibility", "moderationStatus");
CREATE INDEX "JobPosting_origin_capturedAt_idx" ON "JobPosting"("origin", "capturedAt");
CREATE UNIQUE INDEX "JobPosting_userId_dedupeKey_key" ON "JobPosting"("userId", "dedupeKey");
CREATE TABLE "new_ResumeVariant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL DEFAULT 'owner',
    "name" TEXT NOT NULL,
    "contentMd" TEXT NOT NULL,
    "groupId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "sourceFilename" TEXT,
    "parsedJson" TEXT NOT NULL DEFAULT '{}',
    "tagsJson" TEXT NOT NULL DEFAULT '[]',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ResumeVariant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ResumeVariant" ("contentMd", "createdAt", "id", "isDefault", "name", "parsedJson", "sourceFilename", "tagsJson", "updatedAt", "userId") SELECT "contentMd", "createdAt", "id", "isDefault", "name", "parsedJson", "sourceFilename", "tagsJson", "updatedAt", "userId" FROM "ResumeVariant";
DROP TABLE "ResumeVariant";
ALTER TABLE "new_ResumeVariant" RENAME TO "ResumeVariant";
CREATE INDEX "ResumeVariant_userId_idx" ON "ResumeVariant"("userId");
CREATE INDEX "ResumeVariant_userId_groupId_idx" ON "ResumeVariant"("userId", "groupId");
CREATE TABLE "new_Subscription" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planVersionId" TEXT,
    "amountSnapshot" INTEGER,
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "providerSubscriptionId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "currentPeriodStart" DATETIME,
    "currentPeriodEnd" DATETIME,
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" DATETIME,
    "graceUntil" DATETIME,
    "endedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Subscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Subscription_planVersionId_fkey" FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Subscription" ("cancelAtPeriodEnd", "cancelledAt", "createdAt", "currentPeriodEnd", "currentPeriodStart", "endedAt", "id", "planId", "provider", "providerSubscriptionId", "status", "updatedAt", "userId") SELECT "cancelAtPeriodEnd", "cancelledAt", "createdAt", "currentPeriodEnd", "currentPeriodStart", "endedAt", "id", "planId", "provider", "providerSubscriptionId", "status", "updatedAt", "userId" FROM "Subscription";
DROP TABLE "Subscription";
ALTER TABLE "new_Subscription" RENAME TO "Subscription";
CREATE UNIQUE INDEX "Subscription_providerSubscriptionId_key" ON "Subscription"("providerSubscriptionId");
CREATE INDEX "Subscription_userId_status_idx" ON "Subscription"("userId", "status");
CREATE INDEX "Subscription_status_currentPeriodEnd_idx" ON "Subscription"("status", "currentPeriodEnd");
CREATE INDEX "Subscription_provider_providerSubscriptionId_idx" ON "Subscription"("provider", "providerSubscriptionId");
CREATE INDEX "Subscription_planVersionId_idx" ON "Subscription"("planVersionId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "ResumeFile_resumeVariantId_key" ON "ResumeFile"("resumeVariantId");

-- CreateIndex
CREATE INDEX "ResumeFile_sha256_idx" ON "ResumeFile"("sha256");

-- CreateIndex
CREATE INDEX "ResumeSkill_normalized_idx" ON "ResumeSkill"("normalized");

-- CreateIndex
CREATE UNIQUE INDEX "ResumeSkill_resumeVariantId_normalized_key" ON "ResumeSkill"("resumeVariantId", "normalized");

-- CreateIndex
CREATE INDEX "PlanVersion_planId_active_idx" ON "PlanVersion"("planId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "PlanVersion_planId_version_key" ON "PlanVersion"("planId", "version");

-- CreateIndex
CREATE INDEX "SubscriptionEvent_subscriptionId_createdAt_idx" ON "SubscriptionEvent"("subscriptionId", "createdAt");

-- CreateIndex
CREATE INDEX "SubscriptionEvent_userId_createdAt_idx" ON "SubscriptionEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "JobPermission_granteeId_status_idx" ON "JobPermission"("granteeId", "status");

-- CreateIndex
CREATE INDEX "JobPermission_ownerId_idx" ON "JobPermission"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "JobPermission_jobId_granteeId_key" ON "JobPermission"("jobId", "granteeId");

-- CreateIndex
CREATE INDEX "JobAccessRequest_jobId_status_idx" ON "JobAccessRequest"("jobId", "status");

-- CreateIndex
CREATE INDEX "JobAccessRequest_ownerId_status_idx" ON "JobAccessRequest"("ownerId", "status");

-- CreateIndex
CREATE INDEX "JobAccessRequest_requesterId_createdAt_idx" ON "JobAccessRequest"("requesterId", "createdAt");

-- CreateIndex
CREATE INDEX "JobActivity_jobId_createdAt_idx" ON "JobActivity"("jobId", "createdAt");

-- CreateIndex
CREATE INDEX "JobActivity_kind_createdAt_idx" ON "JobActivity"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_createdAt_idx" ON "Notification"("userId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_userId_dedupeKey_key" ON "Notification"("userId", "dedupeKey");
