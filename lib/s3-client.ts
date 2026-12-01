/**
 * S3 CLIENT - EXTENDED FOR CHAT STORAGE
 *
 * This file extends the existing S3AvatarStorage class to support chat storage
 * following the same patterns as avatar storage for consistency and maintainability.
 *
 * The chat storage implementation includes:
 * - Individual JSON files for each entity
 * - Same S3 bucket configuration
 * - Consistent error handling and logging
 * - Same credential management and configuration
 *
 * Architecture Decision:
 * Instead of creating a separate ChatS3Storage class, we extended the existing
 * S3AvatarStorage class to leverage the existing infrastructure and maintain
 * consistency with the codebase patterns.
 */

import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { gzip, gunzip } from "zlib";
import { promisify } from "util";
import type { Avatar, VersionManifest, AvatarVersion } from "./avatar-storage";
import type { ChatSession, ChatMessage, ChatSessionMetadata, VideoAudioProfile, CaseStudy, InteractionLog } from "@/types";
import {
  getSeededCaseStudy,
  isSeededCaseStudyId,
  listSeededCaseStudies,
} from "@/lib/case-study/seeded";
import type { Cohort } from "@/types/cohort";
import type { InterviewTranscript } from "./interview/transcript";
import type { DifficultConversationRecord } from "@/lib/difficult-conversation/types";

// S3 client configuration - shared between avatar and chat storage
const s3Client = new S3Client({
  region: process.env.AWS_REGION || "us-east-2", // Updated to match bucket region
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
});

// S3 bucket and prefix constants
const BUCKET_NAME = process.env.AWS_S3_BUCKET_NAME!; // Same bucket as avatars

// Local practice must work without shared cloud credentials. This process-local
// store is intentionally development-only: it never contacts S3, is wiped on
// server restart, and is used solely for documents/transcripts created here.
const localDevelopmentObjects = new Map<string, Uint8Array>();
const useLocalDevelopmentStorage = process.env.NODE_ENV === "development";

const AVATARS_PREFIX = "avatars/"; // Existing avatar storage prefix
const CHATS_PREFIX = "chats/"; // NEW: Chat storage prefix
const VERSION_FILE = "avatars/version.json"; // Avatar version manifest
export const KNOWLEDGE_BASE_PREFIX = "knowledge-base/"; // Existing knowledge base prefix
export const METADATA_SUFFIX = "metadata.json"; // Existing metadata file suffix

// Index file for chat session metadata
const CHAT_INDEX_FILE = `${CHATS_PREFIX}index.json`;

// Profile storage prefix and index
const PROFILES_PREFIX = "profiles/";
const PROFILE_INDEX_FILE = `${PROFILES_PREFIX}index.json`;

// Case storage prefix and index
const CASES_PREFIX = "cases/";
const CASE_INDEX_FILE = `${CASES_PREFIX}index.json`;

// Difficult-conversation storage prefix and index (NEW object type — not cases/)
export const DIFFICULT_CONVERSATIONS_PREFIX = "difficult-conversations/";
const DIFFICULT_CONVERSATION_INDEX_FILE = `${DIFFICULT_CONVERSATIONS_PREFIX}index.json`;

export type DifficultConversationIndexEntry = {
  id: string;
  title: string;
  avatarRole: string;
  difficulty: string;
  published: boolean;
  ownerId: string | null;
  updatedAt: string;
};

// Cohort storage prefix and index
const COHORTS_PREFIX = "cohorts/";
const COHORT_INDEX_FILE = `${COHORTS_PREFIX}index.json`;

// Interaction log storage prefix
// Structure: interactions/{studentEmail}/{caseId}/{logId}.json
const INTERACTIONS_PREFIX = "interactions/";

// Interview resume storage prefix. Resume PDFs are private objects: this app never
// returns an S3 URL, and access is mediated by authenticated server routes.
const INTERVIEW_RESUMES_PREFIX = "resumes/";

// Interview job-description storage prefix. Same privacy contract as resumes
// above: the posting PDF is a private object, this app never returns an S3 URL
// or key to the browser, and access is mediated by authenticated server routes.
// Structure: job-descriptions/{userId}/{jobDescriptionId}.pdf
const INTERVIEW_JOB_DESCRIPTIONS_PREFIX = "job-descriptions/";

// Interview transcript storage prefix. Canonical transcript objects; the
// InterviewReport Postgres row only caches the server-derived key.
// Structure: interviews/{userId}/{reportId}.json
const INTERVIEW_TRANSCRIPTS_PREFIX = "interviews/";

// Practice-pitch deck storage prefix.
// Structure: decks/{userId}/{deckId}/{relativeKey}
// Objects are PRIVATE — no public ACL, no presigned URL helper.
const DECKS_PREFIX = "decks/";
// Staged chunks of a deck upload too large for one Vercel request (4.5 MB cap).
// Structure: deck-uploads/{userId}/{uploadId}/part-NNN — PRIVATE, deleted after assembly.
const DECK_UPLOADS_PREFIX = "deck-uploads/";

// Global compression switch for chat sessions
const ENABLE_CHAT_COMPRESSION =
  process.env.ENABLE_CHAT_COMPRESSION === "false" || true;

// Compression utilities
const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

export class S3AvatarStorage {
  /**
   * Compression helper functions for chat sessions
   */
  private async compressData(
    data: string,
    sessionId?: string
  ): Promise<Buffer> {
    const startTime = Date.now();
    const originalSize = Buffer.byteLength(data, "utf8");
    const compressed = await gzipAsync(Buffer.from(data, "utf8"));
    const compressedSize = compressed.length;
    const compressionTime = Date.now() - startTime;
    const compressionRate = (
      ((originalSize - compressedSize) / originalSize) *
      100
    ).toFixed(1);

    if (sessionId) {
      console.log(
        `Compression stats for ${sessionId}: ${originalSize}B → ${compressedSize}B (${compressionRate}% reduction) in ${compressionTime}ms`
      );
    }

    return compressed;
  }

  private async decompressData(
    buffer: Buffer,
    sessionId?: string
  ): Promise<string> {
    const startTime = Date.now();
    const compressedSize = buffer.length;
    const decompressed = await gunzipAsync(buffer);
    const decompressedSize = decompressed.length;
    const decompressionTime = Date.now() - startTime;

    if (sessionId) {
      console.log(
        `Decompression stats for ${sessionId}: ${compressedSize}B → ${decompressedSize}B in ${decompressionTime}ms`
      );
    }

    return decompressed.toString("utf8");
  }

  private getChatKeyVariants(sessionId: string): string[] {
    const baseKey = `${CHATS_PREFIX}${sessionId}`;
    return [`${baseKey}.json`, `${baseKey}.json.gz`];
  }

  // Download a file from S3
  async downloadFile(key: string): Promise<{
    body: Uint8Array;
    contentType?: string;
  }> {
    const localObject = useLocalDevelopmentStorage
      ? localDevelopmentObjects.get(key)
      : undefined;
    if (localObject) {
      return { body: localObject };
    }

    const command = new GetObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
    });

    const response = await s3Client.send(command);

    if (!response.Body) {
      throw new Error("File not found");
    }

    const body = await response.Body.transformToByteArray();
    return {
      body,
      contentType: response.ContentType,
    };
  }

  // Delete a file from S3
  async deleteFile(key: string): Promise<void> {
    const command = new DeleteObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
    });

    await s3Client.send(command);
  }

  // Get version manifest from S3
  async getVersionManifest(): Promise<VersionManifest> {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: VERSION_FILE,
      });

      const response = await s3Client.send(command);
      if (!response.Body) {
        throw new Error("No version file found");
      }

      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error) {
      // If version file doesn't exist, create initial manifest
      const initialManifest: VersionManifest = {
        overallVersion: Date.now(),
        avatars: {},
      };

      await this.updateVersionManifest(initialManifest);
      return initialManifest;
    }
  }

  // Update version manifest in S3
  async updateVersionManifest(manifest: VersionManifest): Promise<void> {
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: VERSION_FILE,
      Body: JSON.stringify(manifest, null, 2),
      ContentType: "application/json",
    });

    await s3Client.send(command);
  }

  // Get avatar data from S3
  async getAvatar(id: string): Promise<Avatar | null> {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: `${AVATARS_PREFIX}${id}/${id}.json`,
      });

      const response = await s3Client.send(command);
      if (!response.Body) {
        return null;
      }

      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error) {
      console.error(`Failed to get avatar ${id}:`, error);
      return null;
    }
  }

  // Save avatar to S3
  async saveAvatar(avatar: Avatar): Promise<number> {
    const version = Date.now();

    // Save avatar data
    const avatarCommand = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: `${AVATARS_PREFIX}${avatar.id}/${avatar.id}.json`,
      Body: JSON.stringify(avatar, null, 2),
      ContentType: "application/json",
    });

    await s3Client.send(avatarCommand);

    // Update version manifest
    const manifest = await this.getVersionManifest();
    manifest.overallVersion = version;
    manifest.avatars[avatar.id] = {
      version,
      published: avatar.published || false,
    };

    await this.updateVersionManifest(manifest);

    return version;
  }

  // Delete avatar from S3
  async deleteAvatar(id: string): Promise<void> {
    // Delete avatar file
    const deleteCommand = new DeleteObjectCommand({
      Bucket: BUCKET_NAME,
      Key: `${AVATARS_PREFIX}${id}/${id}.json`,
    });

    await s3Client.send(deleteCommand);

    // Update version manifest
    const manifest = await this.getVersionManifest();
    delete manifest.avatars[id];
    manifest.overallVersion = Date.now();

    await this.updateVersionManifest(manifest);
  }

  // List all avatars (for admin/sync purposes)
  async listAllAvatars(): Promise<Avatar[]> {
    const avatars: Avatar[] = [];

    try {
      const command = new ListObjectsV2Command({
        Bucket: BUCKET_NAME,
        Prefix: AVATARS_PREFIX,
        Delimiter: "/",
      });

      const response = await s3Client.send(command);

      if (response.CommonPrefixes) {
        for (const prefix of response.CommonPrefixes) {
          if (prefix.Prefix) {
            const id = prefix.Prefix.replace(AVATARS_PREFIX, "").replace(
              "/",
              ""
            );
            if (id && id !== "version.json") {
              const avatar = await this.getAvatar(id);
              if (avatar) {
                avatars.push(avatar);
              }
            }
          }
        }
      }
    } catch (error) {
      console.error("Failed to list avatars:", error);
    }

    return avatars;
  }

  // Compare versions for sync
  async compareVersions(localVersions: Record<string, number>): Promise<{
    needsUpdate: string[];
    conflicts: string[];
    serverVersions: Record<string, AvatarVersion>;
  }> {
    const manifest = await this.getVersionManifest();
    const needsUpdate: string[] = [];
    const conflicts: string[] = [];

    // Check each server avatar against local versions
    for (const [avatarId, serverVersion] of Object.entries(manifest.avatars)) {
      const localVersion = localVersions[avatarId] || 0;

      if (serverVersion.version > localVersion) {
        needsUpdate.push(avatarId);
      }
    }

    // TODO: Implement conflict detection for when local version > server version
    // This would happen if user has unsaved changes and server was updated by someone else

    return {
      needsUpdate,
      conflicts,
      serverVersions: manifest.avatars,
    };
  }

  // Check if avatar exists
  async avatarExists(id: string): Promise<boolean> {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: `${AVATARS_PREFIX}${id}/${id}.json`,
      });

      await s3Client.send(command);
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * ==================================================================================
   * CHAT STORAGE METHODS - NEW IMPLEMENTATION
   * ==================================================================================
   *
   * The following methods implement the chat storage requirements.
   * These methods follow the EXACT same patterns as avatar storage to ensure:
   * 1. Consistency in error handling and logging
   * 2. Same S3 configuration and credentials
   * 3. Similar method signatures and return types
   * 4. Maintainable and predictable codebase
   *
   * Storage Structure:
   * chats/{sessionId}.json - Individual JSON files for each chat session
   *
   * This mirrors the avatar storage structure:
   * avatars/{avatarId}/{avatarId}.json - Individual JSON files for each avatar
   */

  /**
   * Save Chat Session to S3 and update the index file.
   *
   * Storage Pattern: chats/{sessionId}.json or chats/{sessionId}.json.gz (if compression enabled)
   * Also updates chats/index.json with session metadata.
   */
  async saveChatSession(session: ChatSession): Promise<void> {
    const sessionData = JSON.stringify(session, null, 2);
    const sessionId = session.metadata.sessionId;

    let key: string;
    let body: string | Buffer;
    let contentType: string;

    if (ENABLE_CHAT_COMPRESSION) {
      key = `${CHATS_PREFIX}${sessionId}.json.gz`;
      body = await this.compressData(sessionData, sessionId);
      contentType = "application/gzip";
    } else {
      key = `${CHATS_PREFIX}${sessionId}.json`;
      body = sessionData;
      contentType = "application/json";
    }

    // Save the session file
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: body,
      ContentType: contentType,
    });
    await s3Client.send(command);

    // Update the index file
    let index = await this.readChatIndex();
    // Remove any existing entry for this sessionId
    index = index.filter((meta) => meta.sessionId !== sessionId);
    // Add the new/updated metadata
    index.push(session.metadata);
    // Sort by startTime descending (newest first)
    index.sort((a, b) => b.startTime - a.startTime);
    await this.writeChatIndex(index);
    console.log(`Stored chat session in S3: ${key} and updated index.json`);
  }

  /**
   * Get Chat Session from S3
   *
   * Retrieves a specific chat session by sessionId for:
   * - API endpoints returning session data
   * - Analytics and reporting
   * - Session recovery and debugging
   *
   * Returns null if session doesn't exist (same pattern as getAvatar)
   * Tries both .json and .json.gz files for backward compatibility
   */
  async getChatSession(sessionId: string): Promise<ChatSession | null> {
    const keyVariants = this.getChatKeyVariants(sessionId);

    for (const key of keyVariants) {
      try {
        const command = new GetObjectCommand({
          Bucket: BUCKET_NAME,
          Key: key,
        });

        const response = await s3Client.send(command);
        if (!response.Body) {
          continue;
        }

        const buffer = await response.Body.transformToByteArray();
        let content: string;

        if (key.endsWith(".gz")) {
          content = await this.decompressData(Buffer.from(buffer), sessionId);
        } else {
          content = Buffer.from(buffer).toString("utf8");
        }

        return JSON.parse(content);
      } catch (error: any) {
        // Continue to next variant if this one fails
        if (
          error.name === "NoSuchKey" ||
          error.$metadata?.httpStatusCode === 404
        ) {
          continue;
        }
        // Re-throw other errors (permissions, network, etc.)
        console.error(
          `Failed to get chat session ${sessionId} with key ${key}:`,
          error
        );
      }
    }

    return null;
  }

  /**
   * List Chat Sessions with Advanced Filtering
   *
   * Returns chat session metadata only for efficient listing and analytics.
   * Use getChatSession() separately if you need the full session data with messages.
   *
   * Filtering capabilities:
   * - avatarId: Get all chats for a specific avatar
   * - userId: Get all chats for a specific user
   * - startDate/endDate: Time-based filtering
   * - limit: Pagination support for large datasets
   *
   * Performance Optimizations:
   * - Only reads the chat index file (single S3 operation)
   * - All filtering happens in memory on metadata
   * - No individual session file fetches required
   * - Extremely fast even with thousands of sessions
   * - Index file is sorted by startTime (newest first) for optimal pagination
   */
  async listChatSessions(options?: {
    avatarId?: string;
    userId?: string;
    startDate?: Date;
    endDate?: Date;
    limit?: number;
  }): Promise<ChatSessionMetadata[]> {
    try {
      // Read the chat index for efficient filtering
      const chatIndex = await this.readChatIndex();

      // Apply filtering on metadata (all in memory - very fast)
      let filteredMetadata = chatIndex;

      if (options?.avatarId) {
        filteredMetadata = filteredMetadata.filter(
          (meta) => meta.avatarId === options.avatarId
        );
      }

      if (options?.userId) {
        filteredMetadata = filteredMetadata.filter(
          (meta) => meta.userId === options.userId
        );
      }

      if (options?.startDate) {
        filteredMetadata = filteredMetadata.filter(
          (meta) => meta.startTime >= options.startDate!.getTime()
        );
      }

      if (options?.endDate) {
        filteredMetadata = filteredMetadata.filter(
          (meta) => meta.endTime <= options.endDate!.getTime()
        );
      }

      // Apply limit to results
      if (options?.limit) {
        filteredMetadata = filteredMetadata.slice(0, options.limit);
      }

      return filteredMetadata;
    } catch (error) {
      console.error("Failed to list chat sessions:", error);
      return [];
    }
  }

  /**
   * Read the chat session index file from S3.
   * Returns an array of ChatSessionMetadata objects, or an empty array if not found.
   */
  async readChatIndex(): Promise<ChatSessionMetadata[]> {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: CHAT_INDEX_FILE,
      });
      const response = await s3Client.send(command);
      if (!response.Body) return [];
      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error: any) {
      // If index file doesn't exist, return empty array
      if (
        error.name === "NoSuchKey" ||
        error.$metadata?.httpStatusCode === 404
      ) {
        return [];
      }
      throw error;
    }
  }

  /**
   * Write the chat session index file to S3.
   * Accepts an array of ChatSessionMetadata objects.
   */
  async writeChatIndex(index: ChatSessionMetadata[]): Promise<void> {
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: CHAT_INDEX_FILE,
      Body: JSON.stringify(index, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);
  }

  /**
   * Delete Chat Session from S3 and update the index file.
   * Tries both .json and .json.gz files for backward compatibility
   * Note: S3 DeleteObject succeeds even if the key doesn't exist, so we try both variants
   */
  async deleteChatSession(sessionId: string): Promise<void> {
    const keyVariants = this.getChatKeyVariants(sessionId);

    // First, check if the session exists in any format
    const sessionExists = await this.chatSessionExists(sessionId);
    if (!sessionExists) {
      throw new Error(`Chat session ${sessionId} not found in any format`);
    }

    // Delete both variants (S3 doesn't error if key doesn't exist)
    const deletePromises = keyVariants.map(async (key) => {
      try {
        const command = new DeleteObjectCommand({
          Bucket: BUCKET_NAME,
          Key: key,
        });
        await s3Client.send(command);
        console.log(`Attempted deletion of: ${key}`);
      } catch (error: any) {
        // Log but don't throw - continue with other deletions
        console.error(
          `Error deleting chat session ${sessionId} with key ${key}:`,
          error
        );
      }
    });

    // Execute all deletions in parallel
    await Promise.all(deletePromises);

    // Update the index file
    let index = await this.readChatIndex();
    index = index.filter((meta) => meta.sessionId !== sessionId);
    await this.writeChatIndex(index);
    console.log(
      `Deleted chat session ${sessionId} from S3 and updated index.json`
    );
  }

  /**
   * Check if Chat Session Exists in S3
   *
   * Efficiently checks if a chat session exists without downloading the full content.
   * Uses S3 HeadObject operation which only returns metadata.
   * Tries both .json and .json.gz files for backward compatibility
   *
   * Use cases:
   * - Duplicate prevention before saving
   * - Existence validation before operations
   * - Quick session lookup for APIs
   *
   * Performance:
   * - Very fast (only metadata, no content download)
   * - Minimal data transfer
   * - Efficient for large session files
   */
  async chatSessionExists(sessionId: string): Promise<boolean> {
    const keyVariants = this.getChatKeyVariants(sessionId);

    for (const key of keyVariants) {
      try {
        const command = new HeadObjectCommand({
          Bucket: BUCKET_NAME,
          Key: key,
        });

        // Get object metadata only (no content download)
        await s3Client.send(command);
        return true;
      } catch (error: any) {
        // Continue to next variant if this one fails
        if (
          error.name === "NoSuchKey" ||
          error.$metadata?.httpStatusCode === 404
        ) {
          continue;
        }
        // Re-throw other errors (permissions, network, etc.)
        throw error;
      }
    }

    return false;
  }

  /**
   * Get Chat Session Metadata for Specific Avatar
   *
   * Convenience method for avatar-specific analytics.
   * Returns metadata only - use getChatSession() if you need full session data.
   *
   * Use cases:
   * - Avatar performance metrics (how many chats, average length, etc.)
   * - A/B testing different avatar configurations
   * - Conversation quality analysis per avatar
   */
  async getChatSessionsForAvatar(
    avatarId: string,
    limit: number = 100
  ): Promise<ChatSessionMetadata[]> {
    return this.listChatSessions({ avatarId, limit });
  }

  /**
   * Get Chat Session Metadata for Specific User
   *
   * Convenience method for user-specific analytics and history.
   * Returns metadata only - use getChatSession() if you need full session data.
   *
   * Use cases:
   * - User engagement tracking
   * - Personalized chat history
   * - User behavior analysis
   */
  async getChatSessionsForUser(
    userId: string,
    limit: number = 100
  ): Promise<ChatSessionMetadata[]> {
    return this.listChatSessions({ userId, limit });
  }

  /**
   * Create Chat Session Object
   *
   * Factory method to create properly structured ChatSession objects.
   *
   * This method ensures:
   * - Consistent session structure across the application
   * - Proper metadata calculation (start/end times, message count)
   * - Standard audit fields (createdAt, updatedAt)
   * - Default values for optional fields
   */
  createChatSession(
    sessionId: string,
    avatarId: string,
    avatarName: string,
    messages: ChatMessage[],
    options?: {
      userId?: string;
      userName?: string;
      isKioskMode?: boolean;
      location?: string;
    }
  ): ChatSession {
    const now = new Date().toISOString();
    // Calculate start/end times from message timestamps
    const startTime = messages.length > 0 ? messages[0].timestamp : Date.now();
    const endTime =
      messages.length > 0
        ? messages[messages.length - 1].timestamp
        : Date.now();

    return {
      metadata: {
        sessionId,
        avatarId,
        avatarName,
        userId: options?.userId,
        userName: options?.userName,
        startTime,
        endTime,
        messageCount: messages.length,
        isKioskMode: options?.isKioskMode || false,
        location: options?.location,
      },
      messages,
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * ==================================================================================
   * VIDEO/AUDIO PROFILE STORAGE METHODS
   * ==================================================================================
   *
   * Storage Structure:
   * profiles/{profileId}.json - Individual JSON files for each profile
   * profiles/index.json - Index of all profile metadata for fast listing
   */

  async saveProfile(profile: VideoAudioProfile): Promise<void> {
    const key = `${PROFILES_PREFIX}${profile.id}.json`;

    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: JSON.stringify(profile, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);

    let index = await this.readProfileIndex();
    index = index.filter((p) => p.id !== profile.id);
    index.push({
      id: profile.id,
      name: profile.name,
      quality: profile.quality,
      avatarName: profile.avatarName,
      language: profile.language,
      lastEditedAt: profile.lastEditedAt,
    });
    index.sort(
      (a, b) =>
        new Date(b.lastEditedAt).getTime() - new Date(a.lastEditedAt).getTime()
    );
    await this.writeProfileIndex(index);
  }

  async getProfile(id: string): Promise<VideoAudioProfile | null> {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: `${PROFILES_PREFIX}${id}.json`,
      });

      const response = await s3Client.send(command);
      if (!response.Body) return null;

      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error: any) {
      if (
        error.name === "NoSuchKey" ||
        error.$metadata?.httpStatusCode === 404
      ) {
        return null;
      }
      console.error("Failed to get profile:", id, error);
      return null;
    }
  }

  async listProfiles(): Promise<VideoAudioProfile[]> {
    try {
      const index = await this.readProfileIndex();
      const profiles: VideoAudioProfile[] = [];

      for (const entry of index) {
        const profile = await this.getProfile(entry.id);
        if (profile) profiles.push(profile);
      }

      return profiles;
    } catch (error) {
      console.error("Failed to list profiles:", error);
      return [];
    }
  }

  async deleteProfile(id: string): Promise<void> {
    const command = new DeleteObjectCommand({
      Bucket: BUCKET_NAME,
      Key: `${PROFILES_PREFIX}${id}.json`,
    });
    await s3Client.send(command);

    let index = await this.readProfileIndex();
    index = index.filter((p) => p.id !== id);
    await this.writeProfileIndex(index);
  }

  async profileExists(id: string): Promise<boolean> {
    try {
      const command = new HeadObjectCommand({
        Bucket: BUCKET_NAME,
        Key: `${PROFILES_PREFIX}${id}.json`,
      });
      await s3Client.send(command);
      return true;
    } catch {
      return false;
    }
  }

  private async readProfileIndex(): Promise<
    Array<{
      id: string;
      name: string;
      quality: string;
      avatarName: string;
      language: string;
      lastEditedAt: string;
    }>
  > {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: PROFILE_INDEX_FILE,
      });
      const response = await s3Client.send(command);
      if (!response.Body) return [];
      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error: any) {
      if (
        error.name === "NoSuchKey" ||
        error.$metadata?.httpStatusCode === 404
      ) {
        return [];
      }
      throw error;
    }
  }

  private async writeProfileIndex(
    index: Array<{
      id: string;
      name: string;
      quality: string;
      avatarName: string;
      language: string;
      lastEditedAt: string;
    }>
  ): Promise<void> {
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: PROFILE_INDEX_FILE,
      Body: JSON.stringify(index, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);
  }

  /**
   * ==================================================================================
   * CASE STUDY STORAGE METHODS
   * ==================================================================================
   *
   * Storage Structure:
   * cases/{caseId}.json - Individual JSON files for each case
   * cases/index.json - Index of all case metadata for fast listing
   */

  async saveCase(caseStudy: CaseStudy): Promise<void> {
    // Built-in case studies (lib/case-study/seeded.ts) are code, not S3 data.
    if (isSeededCaseStudyId(caseStudy.id)) {
      throw new Error(`Case '${caseStudy.id}' is built in and read-only`);
    }
    const key = `${CASES_PREFIX}${caseStudy.id}.json`;

    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: JSON.stringify(caseStudy, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);

    let index = await this.readCaseIndex();
    index = index.filter((c) => c.id !== caseStudy.id);
    index.push({
      id: caseStudy.id,
      name: caseStudy.name,
      avatarCount: caseStudy.avatars.length,
      lastEditedAt: caseStudy.lastEditedAt,
    });
    index.sort(
      (a, b) =>
        new Date(b.lastEditedAt).getTime() - new Date(a.lastEditedAt).getTime()
    );
    await this.writeCaseIndex(index);
  }

  async getCase(id: string): Promise<CaseStudy | null> {
    const seeded = getSeededCaseStudy(id);
    if (seeded) return seeded;
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: `${CASES_PREFIX}${id}.json`,
      });

      const response = await s3Client.send(command);
      if (!response.Body) return null;

      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error: any) {
      if (
        error.name === "NoSuchKey" ||
        error.$metadata?.httpStatusCode === 404
      ) {
        return null;
      }
      console.error(`Failed to get case ${id}:`, error);
      return null;
    }
  }

  async listCases(): Promise<CaseStudy[]> {
    // Built-in case studies come first and need no S3 access, so they list
    // even where the bucket is unreachable.
    const cases: CaseStudy[] = listSeededCaseStudies();
    try {
      const index = (await this.readCaseIndex()).filter(
        (entry) => !isSeededCaseStudyId(entry.id)
      );

      for (const entry of index) {
        const caseStudy = await this.getCase(entry.id);
        if (caseStudy) cases.push(caseStudy);
      }

      return cases;
    } catch (error) {
      console.error("Failed to list cases:", error);
      return cases;
    }
  }

  async deleteCase(id: string): Promise<void> {
    if (isSeededCaseStudyId(id)) {
      throw new Error(`Case '${id}' is built in and read-only`);
    }
    const command = new DeleteObjectCommand({
      Bucket: BUCKET_NAME,
      Key: `${CASES_PREFIX}${id}.json`,
    });
    await s3Client.send(command);

    let index = await this.readCaseIndex();
    index = index.filter((c) => c.id !== id);
    await this.writeCaseIndex(index);
  }

  async caseExists(id: string): Promise<boolean> {
    if (isSeededCaseStudyId(id)) return true;
    try {
      const command = new HeadObjectCommand({
        Bucket: BUCKET_NAME,
        Key: `${CASES_PREFIX}${id}.json`,
      });
      await s3Client.send(command);
      return true;
    } catch {
      return false;
    }
  }

  private async readCaseIndex(): Promise<
    Array<{
      id: string;
      name: string;
      avatarCount: number;
      lastEditedAt: string;
    }>
  > {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: CASE_INDEX_FILE,
      });
      const response = await s3Client.send(command);
      if (!response.Body) return [];
      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error: any) {
      if (
        error.name === "NoSuchKey" ||
        error.$metadata?.httpStatusCode === 404
      ) {
        return [];
      }
      throw error;
    }
  }

  private async writeCaseIndex(
    index: Array<{
      id: string;
      name: string;
      avatarCount: number;
      lastEditedAt: string;
    }>
  ): Promise<void> {
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: CASE_INDEX_FILE,
      Body: JSON.stringify(index, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);
  }


  /**
   * ==================================================================================
   * DIFFICULT-CONVERSATION STORAGE METHODS
   * ==================================================================================
   *
   * Storage Structure:
   * difficult-conversations/{id}.json - Individual JSON files for each record
   * difficult-conversations/index.json - Index of lightweight metadata for listing
   *
   * NEW object type — does not touch CASES_PREFIX or case helpers.
   */

  async saveDifficultConversationObject(
    record: DifficultConversationRecord
  ): Promise<void> {
    const safeId = this.sanitizePathSegment(record.id, "difficultConversationId");
    const key = `${DIFFICULT_CONVERSATIONS_PREFIX}${safeId}.json`;

    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: JSON.stringify(record, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);

    let index = await this.readDifficultConversationIndex();
    index = index.filter((entry) => entry.id !== record.id);
    index.push({
      id: record.id,
      title: record.title,
      avatarRole: record.avatarRole,
      difficulty: record.difficulty,
      published: record.published,
      ownerId: record.ownerId,
      updatedAt: record.updatedAt,
    });
    index.sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    await this.writeDifficultConversationIndex(index);
  }

  async getDifficultConversationObject(
    id: string
  ): Promise<DifficultConversationRecord | null> {
    try {
      const safeId = this.sanitizePathSegment(id, "difficultConversationId");
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: `${DIFFICULT_CONVERSATIONS_PREFIX}${safeId}.json`,
      });

      const response = await s3Client.send(command);
      if (!response.Body) return null;

      const content = await response.Body.transformToString();
      return JSON.parse(content) as DifficultConversationRecord;
    } catch (error: any) {
      if (
        error.name === "NoSuchKey" ||
        error.$metadata?.httpStatusCode === 404
      ) {
        return null;
      }
      // sanitizePathSegment throws on bad ids — treat as not found
      if (
        typeof error?.message === "string" &&
        error.message.startsWith("Invalid difficultConversationId")
      ) {
        return null;
      }
      console.error(`Failed to get difficult conversation ${id}:`, error);
      return null;
    }
  }

  async listDifficultConversationObjects(): Promise<
    DifficultConversationIndexEntry[]
  > {
    try {
      return await this.readDifficultConversationIndex();
    } catch (error) {
      console.error("Failed to list difficult conversations:", error);
      return [];
    }
  }

  async deleteDifficultConversationObject(id: string): Promise<void> {
    const safeId = this.sanitizePathSegment(id, "difficultConversationId");
    const command = new DeleteObjectCommand({
      Bucket: BUCKET_NAME,
      Key: `${DIFFICULT_CONVERSATIONS_PREFIX}${safeId}.json`,
    });
    await s3Client.send(command);

    let index = await this.readDifficultConversationIndex();
    index = index.filter((entry) => entry.id !== id);
    await this.writeDifficultConversationIndex(index);
  }

  async difficultConversationExists(id: string): Promise<boolean> {
    try {
      const safeId = this.sanitizePathSegment(id, "difficultConversationId");
      const command = new HeadObjectCommand({
        Bucket: BUCKET_NAME,
        Key: `${DIFFICULT_CONVERSATIONS_PREFIX}${safeId}.json`,
      });
      await s3Client.send(command);
      return true;
    } catch {
      return false;
    }
  }

  private async readDifficultConversationIndex(): Promise<
    DifficultConversationIndexEntry[]
  > {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: DIFFICULT_CONVERSATION_INDEX_FILE,
      });
      const response = await s3Client.send(command);
      if (!response.Body) return [];
      const content = await response.Body.transformToString();
      return JSON.parse(content) as DifficultConversationIndexEntry[];
    } catch (error: any) {
      if (
        error.name === "NoSuchKey" ||
        error.$metadata?.httpStatusCode === 404
      ) {
        return [];
      }
      throw error;
    }
  }

  private async writeDifficultConversationIndex(
    index: DifficultConversationIndexEntry[]
  ): Promise<void> {
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: DIFFICULT_CONVERSATION_INDEX_FILE,
      Body: JSON.stringify(index, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);
  }


  /**
   * ==================================================================================
   * EXISTING KNOWLEDGE BASE METHODS
   * ==================================================================================
   *
   * The following methods are the original knowledge base storage implementation.
   * They remain unchanged to maintain backward compatibility.
   */

  // Store document metadata in S3
  async storeDocumentMetadata(sourceId: string, metadata: any): Promise<void> {
    const key = `${KNOWLEDGE_BASE_PREFIX}${sourceId}/${METADATA_SUFFIX}`;

    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: JSON.stringify(metadata, null, 2),
      ContentType: "application/json",
    });

    await s3Client.send(command);
    console.log(`Stored metadata in S3: ${key}`);
  }

  // Get document metadata from S3
  async getDocumentMetadata(sourceId: string): Promise<any | null> {
    try {
      const key = `${KNOWLEDGE_BASE_PREFIX}${sourceId}/${METADATA_SUFFIX}`;
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      });

      const response = await s3Client.send(command);
      if (!response.Body) {
        return null;
      }

      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error) {
      console.error(`Failed to get document metadata ${sourceId}:`, error);
      return null;
    }
  }

  // Delete document metadata from S3
  async deleteDocumentMetadata(sourceId: string): Promise<void> {
    try {
      const key = `${KNOWLEDGE_BASE_PREFIX}${sourceId}/${METADATA_SUFFIX}`;
      const command = new DeleteObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      });

      await s3Client.send(command);
      console.log(`Deleted metadata from S3: ${key}`);
    } catch (error) {
      console.error(`Failed to delete document metadata ${sourceId}:`, error);
    }
  }

  /**
   * ==================================================================================
   * AVATAR IMAGE METHODS
   * ==================================================================================
   * 
   * These methods handle avatar image upload, retrieval, and deletion.
   * Images are stored as separate files in the avatar's S3 directory.
   */

  /**
   * Upload Avatar Image to S3
   * 
   * Uploads a cropped avatar image and returns the public S3 URL.
   * Images are stored at: avatars/{avatarId}/portrait.{ext}
   */
  async uploadAvatarImage(avatarId: string, imageFile: File): Promise<string> {
    const fileExtension = imageFile.name.split('.').pop()?.toLowerCase() || 'jpg';
    const key = `${AVATARS_PREFIX}${avatarId}/portrait.${fileExtension}`;

    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: new Uint8Array(await imageFile.arrayBuffer()),
      ContentType: imageFile.type,
      ACL: 'public-read', // Make the uploaded image publicly accessible
    });

    await s3Client.send(command);

    // Return public S3 URL
    const region = process.env.AWS_REGION || "us-east-2";
    const publicUrl = `https://${BUCKET_NAME}.s3.${region}.amazonaws.com/${key}`;
    
    console.log(`Avatar image uploaded: ${publicUrl}`);
    return publicUrl;
  }

  /**
   * Delete Avatar Image from S3
   * 
   * Removes the avatar image file and cleans up the portrait URL.
   * Handles both jpg and png extensions for compatibility.
   */
  async deleteAvatarImage(avatarId: string): Promise<void> {
    const extensions = ['jpg', 'jpeg', 'png'];
    
    // Try to delete all possible image formats
    const deletePromises = extensions.map(async (ext) => {
      const key = `${AVATARS_PREFIX}${avatarId}/portrait.${ext}`;
      try {
        const command = new DeleteObjectCommand({
          Bucket: BUCKET_NAME,
          Key: key,
        });
        await s3Client.send(command);
        console.log(`Attempted deletion of avatar image: ${key}`);
      } catch (error: any) {
        // S3 doesn't error if key doesn't exist, but log anyway
        if (error.name !== 'NoSuchKey') {
          console.error(`Error deleting avatar image ${key}:`, error);
        }
      }
    });

    await Promise.all(deletePromises);
  }

  /**
   * Check if Avatar Image Exists
   * 
   * Efficiently checks if an avatar has a custom image without downloading it.
   * Returns the public URL if found, null otherwise.
   */
  async getAvatarImageUrl(avatarId: string): Promise<string | null> {
    const extensions = ['jpg', 'jpeg', 'png'];
    const region = process.env.AWS_REGION || "us-east-2";
    
    for (const ext of extensions) {
      const key = `${AVATARS_PREFIX}${avatarId}/portrait.${ext}`;
      
      try {
        const command = new HeadObjectCommand({
          Bucket: BUCKET_NAME,
          Key: key,
        });
        
        await s3Client.send(command);
        
        // If we reach here, the image exists
        const publicUrl = `https://${BUCKET_NAME}.s3.${region}.amazonaws.com/${key}`;
        return publicUrl;
      } catch (error: any) {
        if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) {
          continue; // Try next extension
        }
        // Re-throw other errors (permissions, network, etc.)
        throw error;
      }
    }
    
    return null; // No image found
  }

  async uploadProfileImage(profileId: string, imageFile: File): Promise<string> {
    const fileExtension = imageFile.name.split('.').pop()?.toLowerCase() || 'jpg';
    const key = `${PROFILES_PREFIX}${profileId}/portrait.${fileExtension}`;

    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: new Uint8Array(await imageFile.arrayBuffer()),
      ContentType: imageFile.type,
      ACL: 'public-read',
    });

    await s3Client.send(command);

    const region = process.env.AWS_REGION || "us-east-2";
    return `https://${BUCKET_NAME}.s3.${region}.amazonaws.com/${key}`;
  }

  async deleteProfileImage(profileId: string): Promise<void> {
    const extensions = ['jpg', 'jpeg', 'png'];

    await Promise.all(
      extensions.map(async (ext) => {
        const key = `${PROFILES_PREFIX}${profileId}/portrait.${ext}`;
        try {
          await s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: key }));
        } catch (error: any) {
          if (error.name !== 'NoSuchKey') {
            console.error("Error deleting profile image:", key, error);
          }
        }
      })
    );
  }

  /**
   * ==================================================================================
   * CASE COVER IMAGE METHODS
   * ==================================================================================
   */

  /**
   * Upload Case Cover Image to S3
   * 
   * Uploads a cover image for a case study and returns the public S3 URL.
   * Images are stored at: cases/{caseId}/cover.{ext}
   */
  async uploadCaseCoverImage(caseId: string, imageFile: File): Promise<string> {
    const fileExtension = imageFile.name.split('.').pop()?.toLowerCase() || 'jpg';
    const key = `${CASES_PREFIX}${caseId}/cover.${fileExtension}`;

    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: new Uint8Array(await imageFile.arrayBuffer()),
      ContentType: imageFile.type,
      ACL: 'public-read',
    });

    await s3Client.send(command);

    const region = process.env.AWS_REGION || "us-east-2";
    const publicUrl = `https://${BUCKET_NAME}.s3.${region}.amazonaws.com/${key}`;
    
    console.log(`Case cover image uploaded: ${publicUrl}`);
    return publicUrl;
  }

  /**
   * Delete Case Cover Image from S3
   * 
   * Removes the case cover image file.
   * Handles multiple extensions for compatibility.
   */
  async deleteCaseCoverImage(caseId: string): Promise<void> {
    const extensions = ['jpg', 'jpeg', 'png', 'webp', 'gif'];
    
    const deletePromises = extensions.map(async (ext) => {
      const key = `${CASES_PREFIX}${caseId}/cover.${ext}`;
      try {
        const command = new DeleteObjectCommand({
          Bucket: BUCKET_NAME,
          Key: key,
        });
        await s3Client.send(command);
        console.log(`Attempted deletion of case cover image: ${key}`);
      } catch (error: unknown) {
        const err = error as { name?: string };
        if (err.name !== 'NoSuchKey') {
          console.error(`Error deleting case cover image ${key}:`, error);
        }
      }
    });

    await Promise.all(deletePromises);
  }

  /**
   * ==================================================================================
   * COHORT STORAGE METHODS
   * ==================================================================================
   */

  async saveCohort(cohort: Cohort): Promise<void> {
    const key = `${COHORTS_PREFIX}${cohort.id}.json`;
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: JSON.stringify(cohort, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);

    const index = await this.readCohortIndex();
    const existingIdx = index.findIndex((c) => c.id === cohort.id);
    const indexEntry = {
      id: cohort.id,
      name: cohort.name,
      accessCode: cohort.accessCode,
      studentCount: cohort.students?.length || 0,
      isActive: cohort.isActive,
      updatedAt: cohort.updatedAt,
    };

    if (existingIdx >= 0) {
      index[existingIdx] = indexEntry;
    } else {
      index.push(indexEntry);
    }
    await this.writeCohortIndex(index);
  }

  async getCohort(id: string): Promise<Cohort | null> {
    try {
      const key = `${COHORTS_PREFIX}${id}.json`;
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      });
      const response = await s3Client.send(command);
      if (!response.Body) return null;
      const content = await response.Body.transformToString();
      return JSON.parse(content) as Cohort;
    } catch (error: any) {
      if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  async getCohortByAccessCode(accessCode: string): Promise<Cohort | null> {
    const index = await this.readCohortIndex();
    const entry = index.find((c) => c.accessCode === accessCode);
    if (!entry) return null;
    return this.getCohort(entry.id);
  }

  async deleteCohort(id: string): Promise<void> {
    const key = `${COHORTS_PREFIX}${id}.json`;
    const command = new DeleteObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
    });
    await s3Client.send(command);

    const index = await this.readCohortIndex();
    const filtered = index.filter((c) => c.id !== id);
    await this.writeCohortIndex(filtered);
  }

  async listCohorts(professorId?: string): Promise<Cohort[]> {
    const index = await this.readCohortIndex();
    const cohorts: Cohort[] = [];

    for (const entry of index) {
      const cohort = await this.getCohort(entry.id);
      if (cohort) {
        if (!professorId || cohort.professorId === professorId) {
          cohorts.push(cohort);
        }
      }
    }

    return cohorts.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  private async readCohortIndex(): Promise<
    Array<{
      id: string;
      name: string;
      accessCode: string;
      studentCount: number;
      isActive: boolean;
      updatedAt: string;
    }>
  > {
    try {
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: COHORT_INDEX_FILE,
      });
      const response = await s3Client.send(command);
      if (!response.Body) return [];
      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error: any) {
      if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) {
        return [];
      }
      throw error;
    }
  }

  private async writeCohortIndex(
    index: Array<{
      id: string;
      name: string;
      accessCode: string;
      studentCount: number;
      isActive: boolean;
      updatedAt: string;
    }>
  ): Promise<void> {
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: COHORT_INDEX_FILE,
      Body: JSON.stringify(index, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);
  }

  /**
   * ==================================================================================
   * INTERACTION LOG STORAGE METHODS
   * ==================================================================================
   *
   * Storage Structure:
   * interactions/{studentEmail}/{caseId}/{logId}.json
   * interactions/{studentEmail}/{caseId}/index.json - list of logs for quick lookup
   */

  /**
   * Sanitize a path segment to prevent path traversal attacks.
   * Only allows alphanumeric characters, hyphens, and underscores.
   * Rejects (throws) rather than silently substituting to prevent collisions.
   */
  private sanitizePathSegment(segment: string, fieldName: string): string {
    // Check for path traversal patterns
    if (segment.includes("..") || segment.includes("/") || segment.includes("\\")) {
      throw new Error(`Invalid ${fieldName}: contains path traversal characters`);
    }
    // Only allow safe characters
    const safe = segment.replace(/[^a-zA-Z0-9_-]/g, "");
    if (safe !== segment) {
      throw new Error(`Invalid ${fieldName}: contains disallowed characters`);
    }
    if (!safe) {
      throw new Error(`Invalid ${fieldName}: cannot be empty after sanitization`);
    }
    return safe;
  }

  private getInteractionKey(studentEmail: string, caseId: string, logId: string): string {
    const safeEmail = studentEmail.toLowerCase().replace(/[^a-z0-9@._-]/g, "_");
    const safeCaseId = this.sanitizePathSegment(caseId, "caseId");
    const safeLogId = this.sanitizePathSegment(logId, "logId");
    return `${INTERACTIONS_PREFIX}${safeEmail}/${safeCaseId}/${safeLogId}.json`;
  }

  /**
   * Store the original resume PDF for an interview attempt.
   *
   * `userId` and `resumeId` are generated/verified server-side before reaching
   * this method. Keeping the object key construction here prevents routes from
   * accidentally turning a client-provided path into an S3 key.
   */
  async saveInterviewResume(
    userId: string,
    resumeId: string,
    file: Uint8Array
  ): Promise<string> {
    const safeUserId = this.sanitizePathSegment(userId, "userId");
    const safeResumeId = this.sanitizePathSegment(resumeId, "resumeId");
    const key = `${INTERVIEW_RESUMES_PREFIX}${safeUserId}/${safeResumeId}.pdf`;

    if (useLocalDevelopmentStorage) {
      localDevelopmentObjects.set(key, file);
      return key;
    }

    await s3Client.send(
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        Body: file,
        ContentType: "application/pdf",
        ContentDisposition: "attachment",
      })
    );

    return key;
  }

  /**
   * Store the original job-description PDF for an interview attempt.
   *
   * Copied deliberately from `saveInterviewResume` above rather than sharing a
   * helper: that method carries a locked Phase 3 contract and is not edited
   * (quick task 003, decision 3). Same guarantees — both key segments are
   * sanitized, `userId` and `jobDescriptionId` are generated/verified
   * server-side before reaching here, and the returned key is for server-side
   * logging/derivation only. It is never returned to a browser.
   */
  async saveInterviewJobDescription(
    userId: string,
    jobDescriptionId: string,
    file: Uint8Array
  ): Promise<string> {
    const safeUserId = this.sanitizePathSegment(userId, "userId");
    const safeJobDescriptionId = this.sanitizePathSegment(
      jobDescriptionId,
      "jobDescriptionId"
    );
    const key = `${INTERVIEW_JOB_DESCRIPTIONS_PREFIX}${safeUserId}/${safeJobDescriptionId}.pdf`;

    if (useLocalDevelopmentStorage) {
      localDevelopmentObjects.set(key, file);
      return key;
    }

    await s3Client.send(
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        Body: file,
        ContentType: "application/pdf",
        ContentDisposition: "attachment",
      })
    );

    return key;
  }

  /**
   * Store the extracted text of an interview PDF that was read in the browser
   * because it was over the direct-upload size. The PDF itself never reaches
   * the server, so this text is the private copy kept in its place, under the
   * same prefix and id the PDF would have had (`.txt` instead of `.pdf`).
   * Same guarantees as the two methods above.
   */
  async saveInterviewDocumentText(
    kind: "resume" | "job-description",
    userId: string,
    documentId: string,
    text: string
  ): Promise<string> {
    const safeUserId = this.sanitizePathSegment(userId, "userId");
    const safeDocumentId = this.sanitizePathSegment(documentId, "documentId");
    const prefix =
      kind === "resume" ? INTERVIEW_RESUMES_PREFIX : INTERVIEW_JOB_DESCRIPTIONS_PREFIX;
    const key = `${prefix}${safeUserId}/${safeDocumentId}.txt`;

    if (useLocalDevelopmentStorage) {
      localDevelopmentObjects.set(key, new TextEncoder().encode(text));
      return key;
    }

    await s3Client.send(
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        Body: text,
        ContentType: "text/plain; charset=utf-8",
        ContentDisposition: "attachment",
      })
    );

    return key;
  }

  /**
   * Write the canonical interview transcript to S3.
   *
   * Keys are server-derived from the authenticated userId and a server-
   * generated reportId — never from client input. If a caller ever accepts
   * a client-supplied reportId (e.g. on a checkpoint request), it must be
   * validated as a UUID belonging to that user's own report before reaching
   * this method; this method itself only sanitizes for path safety, it does
   * not authorize.
   *
   * Not gzipped: these objects are small, and the resume path above does not
   * compress either.
   */
  async saveInterviewTranscript(
    userId: string,
    reportId: string,
    transcript: InterviewTranscript
  ): Promise<string> {
    const safeUserId = this.sanitizePathSegment(userId, "userId");
    const safeReportId = this.sanitizePathSegment(reportId, "reportId");
    const key = `${INTERVIEW_TRANSCRIPTS_PREFIX}${safeUserId}/${safeReportId}.json`;

    if (useLocalDevelopmentStorage) {
      localDevelopmentObjects.set(key, new TextEncoder().encode(JSON.stringify(transcript)));
      return key;
    }

    await s3Client.send(
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        Body: JSON.stringify(transcript),
        ContentType: "application/json",
      })
    );

    return key;
  }

  /**
   * Read the canonical interview transcript back from S3.
   *
   * Same server-derived key construction as `saveInterviewTranscript`.
   * Returns `null` if no transcript has been written yet for this
   * user/report pair; rethrows any other S3 error.
   */
  async getInterviewTranscript(
    userId: string,
    reportId: string
  ): Promise<InterviewTranscript | null> {
    const safeUserId = this.sanitizePathSegment(userId, "userId");
    const safeReportId = this.sanitizePathSegment(reportId, "reportId");
    const key = `${INTERVIEW_TRANSCRIPTS_PREFIX}${safeUserId}/${safeReportId}.json`;

    try {
      const localObject = useLocalDevelopmentStorage
        ? localDevelopmentObjects.get(key)
        : undefined;
      if (localObject) {
        return JSON.parse(new TextDecoder().decode(localObject)) as InterviewTranscript;
      }
      if (useLocalDevelopmentStorage) return null;

      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      });
      const response = await s3Client.send(command);
      if (!response.Body) return null;
      const content = await response.Body.transformToString();
      return JSON.parse(content) as InterviewTranscript;
    } catch (error: any) {
      if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  private getInteractionIndexKey(studentEmail: string, caseId: string): string {
    const safeEmail = studentEmail.toLowerCase().replace(/[^a-z0-9@._-]/g, "_");
    const safeCaseId = this.sanitizePathSegment(caseId, "caseId");
    return `${INTERACTIONS_PREFIX}${safeEmail}/${safeCaseId}/index.json`;
  }

  async saveInteractionLog(log: InteractionLog): Promise<void> {
    const key = this.getInteractionKey(log.studentEmail, log.caseId, log.id);
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: JSON.stringify(log, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(command);

    // Update the index
    const indexKey = this.getInteractionIndexKey(log.studentEmail, log.caseId);
    let index = await this.readInteractionIndex(log.studentEmail, log.caseId);
    index = index.filter((entry) => entry.id !== log.id);
    index.push({
      id: log.id,
      attemptNumber: log.attemptNumber,
      mode: log.mode,
      status: log.status,
      startedAt: log.startedAt,
      completedAt: log.completedAt,
      totalMessages: log.totalMessages,
      totalTimeSeconds: log.totalTimeSeconds,
      evalScore: log.evalScore,
      updatedAt: log.updatedAt,
    });
    index.sort((a, b) => b.startedAt - a.startedAt);

    const indexCommand = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: indexKey,
      Body: JSON.stringify(index, null, 2),
      ContentType: "application/json",
    });
    await s3Client.send(indexCommand);
  }

  async getInteractionLog(studentEmail: string, caseId: string, logId: string): Promise<InteractionLog | null> {
    try {
      const key = this.getInteractionKey(studentEmail, caseId, logId);
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      });
      const response = await s3Client.send(command);
      if (!response.Body) return null;
      const content = await response.Body.transformToString();
      return JSON.parse(content) as InteractionLog;
    } catch (error: any) {
      if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) {
        return null;
      }
      console.error(`Failed to get interaction log:`, error);
      return null;
    }
  }

  async listInteractionLogs(
    studentEmail: string,
    caseId: string
  ): Promise<Array<{
    id: string;
    attemptNumber: number;
    mode: string;
    status: string;
    startedAt: number;
    completedAt?: number;
    totalMessages: number;
    totalTimeSeconds: number;
    evalScore?: number;
    updatedAt: string;
  }>> {
    return this.readInteractionIndex(studentEmail, caseId);
  }

  private async readInteractionIndex(
    studentEmail: string,
    caseId: string
  ): Promise<Array<{
    id: string;
    attemptNumber: number;
    mode: string;
    status: string;
    startedAt: number;
    completedAt?: number;
    totalMessages: number;
    totalTimeSeconds: number;
    evalScore?: number;
    updatedAt: string;
  }>> {
    try {
      const key = this.getInteractionIndexKey(studentEmail, caseId);
      const command = new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
      });
      const response = await s3Client.send(command);
      if (!response.Body) return [];
      const content = await response.Body.transformToString();
      return JSON.parse(content);
    } catch (error: any) {
      if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) {
        return [];
      }
      throw error;
    }
  }

  async getNextAttemptNumber(studentEmail: string, caseId: string): Promise<number> {
    const logs = await this.listInteractionLogs(studentEmail, caseId);
    const assessedLogs = logs.filter((l) => l.mode === "assessed");
    if (assessedLogs.length === 0) return 1;
    return Math.max(...assessedLogs.map((l) => l.attemptNumber)) + 1;
  }

  /**
   * Store a private deck object under decks/{userId}/{deckId}/{relativeKey}.
   *
   * Deck objects are PRIVATE. There is deliberately no presigned-URL or
   * public-ACL variant here — slide images reach the browser only through the
   * authenticated, ownership-checked byte-serving route
   * (app/api/practice/deck/[deckId]/slide/[index]/route.ts). Do not add a
   * URL-returning helper.
   *
   * Keys are server-derived from the authenticated userId and a server-
   * generated deckId — never from client input. `relativeKey` must not contain
   * `..` or a leading `/`.
   */
  async saveDeckObject(
    userId: string,
    deckId: string,
    relativeKey: string,
    body: Buffer | Uint8Array | string,
    contentType: string
  ): Promise<string> {
    if (relativeKey.includes("..") || relativeKey.startsWith("/")) {
      throw new Error(
        'Invalid relativeKey: must not contain ".." or a leading "/"'
      );
    }
    const safeUserId = this.sanitizePathSegment(userId, "userId");
    const safeDeckId = this.sanitizePathSegment(deckId, "deckId");
    const key = `${DECKS_PREFIX}${safeUserId}/${safeDeckId}/${relativeKey}`;

    await s3Client.send(
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        Body: body,
        ContentType: contentType,
      })
    );

    return key;
  }

  /**
   * Read a private deck object. Returns null on NoSuchKey.
   *
   * Deck objects are PRIVATE. There is deliberately no presigned-URL or
   * public-ACL variant here — slide images reach the browser only through the
   * authenticated, ownership-checked byte-serving route
   * (app/api/practice/deck/[deckId]/slide/[index]/route.ts). Do not add a
   * URL-returning helper.
   */
  async getDeckObject(
    userId: string,
    deckId: string,
    relativeKey: string
  ): Promise<{ body: Buffer; contentType: string } | null> {
    if (relativeKey.includes("..") || relativeKey.startsWith("/")) {
      throw new Error(
        'Invalid relativeKey: must not contain ".." or a leading "/"'
      );
    }
    const safeUserId = this.sanitizePathSegment(userId, "userId");
    const safeDeckId = this.sanitizePathSegment(deckId, "deckId");
    const key = `${DECKS_PREFIX}${safeUserId}/${safeDeckId}/${relativeKey}`;

    try {
      const response = await s3Client.send(
        new GetObjectCommand({
          Bucket: BUCKET_NAME,
          Key: key,
        })
      );
      if (!response.Body) return null;
      const bytes = await response.Body.transformToByteArray();
      return {
        body: Buffer.from(bytes),
        contentType: response.ContentType ?? "application/octet-stream",
      };
    } catch (error: any) {
      if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Stage one chunk of a large deck upload under
   * deck-uploads/{userId}/{uploadId}/part-NNN.
   *
   * Vercel caps a function request body at 4.5 MB, so decks above that are
   * sent in chunks to our own API and reassembled server-side. Parts are
   * PRIVATE like every deck object; the browser never sees a key or URL.
   * `uploadId` is server-generated. Parts are deleted once the deck is
   * assembled.
   */
  async saveDeckUploadPart(
    userId: string,
    uploadId: string,
    partIndex: number,
    body: Buffer
  ): Promise<void> {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: this.deckUploadPartKey(userId, uploadId, partIndex),
        Body: body,
        ContentType: "application/octet-stream",
      })
    );
  }

  /** Read one staged deck-upload chunk. Returns null when it is missing. */
  async getDeckUploadPart(
    userId: string,
    uploadId: string,
    partIndex: number
  ): Promise<Buffer | null> {
    try {
      const response = await s3Client.send(
        new GetObjectCommand({
          Bucket: BUCKET_NAME,
          Key: this.deckUploadPartKey(userId, uploadId, partIndex),
        })
      );
      if (!response.Body) return null;
      return Buffer.from(await response.Body.transformToByteArray());
    } catch (error: any) {
      if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  /** Delete staged chunks 0..partCount-1 (best effort; missing parts ignored). */
  async deleteDeckUploadParts(
    userId: string,
    uploadId: string,
    partCount: number
  ): Promise<void> {
    await Promise.all(
      Array.from({ length: partCount }, (_, i) =>
        s3Client
          .send(
            new DeleteObjectCommand({
              Bucket: BUCKET_NAME,
              Key: this.deckUploadPartKey(userId, uploadId, i),
            })
          )
          .catch(() => undefined)
      )
    );
  }

  private deckUploadPartKey(
    userId: string,
    uploadId: string,
    partIndex: number
  ): string {
    if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex > 999) {
      throw new Error("Invalid partIndex");
    }
    const safeUserId = this.sanitizePathSegment(userId, "userId");
    const safeUploadId = this.sanitizePathSegment(uploadId, "uploadId");
    return `${DECK_UPLOADS_PREFIX}${safeUserId}/${safeUploadId}/part-${String(partIndex).padStart(3, "0")}`;
  }
}

/**
 * Export Singleton Instance
 *
 * Follows the same pattern as the original implementation.
 * Provides a single, shared instance across the application for:
 * - Consistent S3 client configuration
 * - Connection pooling and efficiency
 * - Simplified imports across the codebase
 */
export const s3Storage = new S3AvatarStorage();
