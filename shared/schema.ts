import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, boolean, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("chat_users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  role: text("role").notNull(),
  avatar: text("avatar"),
  isOnline: boolean("is_online").default(false),
  lastSeen: timestamp("last_seen"),
  // User personalization fields
  favoriteStyles: text("favorite_styles").array(),
  communicationStyle: text("communication_style").default("standard"), // formal, casual, standard
  totalInteractions: integer("total_interactions").default(0),
});

export const messages = pgTable("chat_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  content: text("content").notNull(),
  userId: varchar("user_id").references(() => users.id),
  isAI: boolean("is_ai").default(false),
  timestamp: timestamp("timestamp").defaultNow(),
  isTyping: boolean("is_typing").default(false),
  chatType: text("chat_type").default("general"), // "general", "private", "design", or "wholesale"
  privateChatUserId: varchar("private_chat_user_id").references(() => users.id), // For private AI chats
  attachments: text("attachments").array(), // Array of file URLs/paths
  attachmentTypes: text("attachment_types").array(), // Array of file types (image, video, audio, document)
  attachmentNames: text("attachment_names").array(), // Array of original file names
  originalImageUrl: text("original_image_url"), // URL of original image if this is an edited version
  editPrompt: text("edit_prompt"), // The editing prompt used to create this version
});

export const conversationSummaries = pgTable("conversation_summaries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  chatType: text("chat_type").notNull(), // "general", "private", or "design"
  userId: varchar("user_id").references(() => users.id), // For private chats
  startMessageIndex: integer("start_message_index").notNull(), // Starting message number
  endMessageIndex: integer("end_message_index").notNull(), // Ending message number
  summary: text("summary").notNull(), // AI-generated summary
  messageCount: integer("message_count").notNull(), // Number of messages in this summary
  createdAt: timestamp("created_at").defaultNow(),
});

export const designModes = pgTable("design_modes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(),
  mode: text("mode").notNull().default("concept"), // "concept", "prints"
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const tasks = pgTable("tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status").notNull().default("pending"), // pending, in_progress, on_review, completed, cancelled
  priority: text("priority").default("medium"), // low, medium, high, urgent
  assignedTo: varchar("assigned_to").references(() => users.id),
  createdBy: varchar("created_by").references(() => users.id).notNull(),
  dueDate: timestamp("due_date"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  relatedMessageId: varchar("related_message_id").references(() => messages.id), // Link to original message if created from chat
  chatType: text("chat_type").default("general"), // Which chat the task belongs to: "general", "private", or "design"
});

export const wholesaleClients = pgTable("wholesale_clients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  companyName: text("company_name").notNull(),
  businessType: text("business_type"), // retail, production, distribution, brand
  website: text("website"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  fullAddress: text("full_address"), // Точный адрес (не только регион)
  socialMedia: text("social_media").array(), // Array of social media links
  productCategories: text("product_categories").array(), // Array of product categories
  region: text("region"),
  companySize: text("company_size"), // small, medium, large
  estimatedVolume: text("estimated_volume"), // estimated order volumes
  priceSegment: text("price_segment"), // economy, medium, premium, luxury
  targetAudience: text("target_audience"), // детский/подростковый/взрослый, мужской/женский/унисекс
  foundingYear: integer("founding_year"), // Год основания
  storeCount: integer("store_count"), // Количество торговых точек
  salesChannels: text("sales_channels").array(), // online-only, offline-only, omnichannel
  revenue: text("revenue"), // Приблизительная выручка/оборот
  employeeCount: text("employee_count"), // Количество сотрудников
  status: text("status").default("potential"), // potential, active, partner, cold
  foundBy: text("found_by").default("AI"), // AI, manual
  sourceUrl: text("source_url"), // URL where info was extracted from
  aiTags: text("ai_tags").array(), // AI-generated tags for categorization
  notes: text("notes"), // Manual notes from managers
  lastContact: timestamp("last_contact"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  addedBy: varchar("added_by").references(() => users.id), // User who added this client
  // VK integration fields
  vkUserId: integer("vk_user_id"), // VK user ID if this client is from VK
  vkConversationId: integer("vk_conversation_id"), // VK conversation ID
  vkProfileUrl: text("vk_profile_url"), // VK profile URL
  isFromVk: boolean("is_from_vk").default(false), // Flag to identify VK contacts
});

// VK Messages table for storing VK conversations
export const vkMessages = pgTable("vk_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  vkMessageId: integer("vk_message_id").notNull(), // Original VK message ID
  vkUserId: integer("vk_user_id").notNull(), // VK user ID who sent the message
  text: text("text"), // Message text content
  date: timestamp("date").notNull(), // Message timestamp
  isOutgoing: boolean("is_outgoing").default(false), // True if sent by us, false if received
  attachments: text("attachments").array(), // VK attachments (photos, docs, etc.)
  conversationMessageId: integer("conversation_message_id"), // VK conversation message ID
  isRead: boolean("is_read").default(false), // Whether message has been read by us
  isImportant: boolean("is_important").default(false), // AI-flagged as important
  leadScore: integer("lead_score"), // AI-calculated lead score (1-10)
  extractedData: text("extracted_data"), // JSON with extracted business data
  aiAnalysis: text("ai_analysis"), // AI analysis of the message
  syncedAt: timestamp("synced_at").defaultNow(), // When message was synced from VK
  createdAt: timestamp("created_at").defaultNow(),
});

// VK Contacts table for managing VK contacts
export const vkContacts = pgTable("vk_contacts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  vkUserId: integer("vk_user_id").notNull().unique(), // VK user ID
  firstName: text("first_name"), // VK first name
  lastName: text("last_name"), // VK last name
  screenName: text("screen_name"), // VK domain/screen name
  photo: text("photo"), // Profile photo URL
  city: text("city"), // User's city
  country: text("country"), // User's country
  lastMessageDate: timestamp("last_message_date"), // Last message from this contact
  messageCount: integer("message_count").default(0), // Total messages from this contact
  leadStatus: text("lead_status").default("unknown"), // unknown, cold, warm, hot, converted
  businessPotential: text("business_potential"), // low, medium, high based on AI analysis
  estimatedOrderValue: integer("estimated_order_value"), // Estimated potential order value
  tags: text("tags").array(), // AI and manual tags
  notes: text("notes"), // Manual notes about this contact
  lastSyncAt: timestamp("last_sync_at").defaultNow(), // Last sync with VK
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  // Link to wholesale client if converted
  wholesaleClientId: varchar("wholesale_client_id").references(() => wholesaleClients.id),
});

// VK Integration Settings
export const vkIntegrationSettings = pgTable("vk_integration_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id).notNull(), // User who owns this integration
  accessToken: text("access_token"), // VK access token (encrypted)
  isActive: boolean("is_active").default(false), // Whether integration is active
  lastSyncAt: timestamp("last_sync_at"), // Last successful sync
  syncInterval: integer("sync_interval").default(300), // Sync interval in seconds (default 5 min)
  autoReplyEnabled: boolean("auto_reply_enabled").default(false), // Auto-reply feature
  autoReplyTemplate: text("auto_reply_template"), // Template for auto-replies
  notificationsEnabled: boolean("notifications_enabled").default(true), // Enable notifications
  leadScoringEnabled: boolean("lead_scoring_enabled").default(true), // Enable AI lead scoring
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  lastSeen: true,
  totalInteractions: true, // Auto-managed
}).extend({
  favoriteStyles: z.array(z.string()).optional(),
  communicationStyle: z.enum(["formal", "casual", "standard"]).optional(),
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  timestamp: true,
}).extend({
  attachments: z.array(z.string()).optional(),
  attachmentTypes: z.array(z.string()).optional(),
  attachmentNames: z.array(z.string()).optional(),
  originalImageUrl: z.string().optional(),
  editPrompt: z.string().optional(),
});

export const insertSummarySchema = createInsertSchema(conversationSummaries).omit({
  id: true,
  createdAt: true,
});

export const insertDesignModeSchema = createInsertSchema(designModes).omit({
  id: true,
  updatedAt: true,
}).extend({
  mode: z.enum(["concept", "prints"]),
});

export const insertTaskSchema = createInsertSchema(tasks).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  status: z.enum(["pending", "in_progress", "on_review", "completed", "cancelled"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  dueDate: z.string().datetime().optional(),
});

export const insertWholesaleClientSchema = createInsertSchema(wholesaleClients).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  businessType: z.enum(["retail", "production", "distribution", "brand"]).optional(),
  companySize: z.enum(["small", "medium", "large"]).optional(),
  priceSegment: z.enum(["economy", "medium", "premium", "luxury"]).optional(),
  status: z.enum(["potential", "active", "partner", "cold"]).optional(),
  foundBy: z.enum(["AI", "manual"]).optional(),
  socialMedia: z.array(z.string()).optional(),
  productCategories: z.array(z.string()).optional(),
  salesChannels: z.array(z.string()).optional(),
  aiTags: z.array(z.string()).optional(),
});

export const insertVkMessageSchema = createInsertSchema(vkMessages).omit({
  id: true,
  syncedAt: true,
  createdAt: true,
}).extend({
  attachments: z.array(z.string()).optional(),
});

export const insertVkContactSchema = createInsertSchema(vkContacts).omit({
  id: true,
  lastSyncAt: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  leadStatus: z.enum(["unknown", "cold", "warm", "hot", "converted"]).optional(),
  businessPotential: z.enum(["low", "medium", "high"]).optional(),
  tags: z.array(z.string()).optional(),
});

export const insertVkIntegrationSettingsSchema = createInsertSchema(vkIntegrationSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertSummary = z.infer<typeof insertSummarySchema>;
export type ConversationSummary = typeof conversationSummaries.$inferSelect;
export type InsertDesignMode = z.infer<typeof insertDesignModeSchema>;
export type DesignMode = typeof designModes.$inferSelect;
export type InsertTask = z.infer<typeof insertTaskSchema>;
export type Task = typeof tasks.$inferSelect;
export type InsertWholesaleClient = z.infer<typeof insertWholesaleClientSchema>;
export type WholesaleClient = typeof wholesaleClients.$inferSelect;
export type InsertVkMessage = z.infer<typeof insertVkMessageSchema>;
export type VkMessage = typeof vkMessages.$inferSelect;
export type InsertVkContact = z.infer<typeof insertVkContactSchema>;
export type VkContact = typeof vkContacts.$inferSelect;
export type InsertVkIntegrationSettings = z.infer<typeof insertVkIntegrationSettingsSchema>;
export type VkIntegrationSettings = typeof vkIntegrationSettings.$inferSelect;

export type MessageWithUser = Message & {
  user?: User;
};

export type TaskWithUsers = Task & {
  assignedToUser?: User;
  createdByUser?: User;
};

export type WholesaleClientWithUser = WholesaleClient & {
  addedByUser?: User;
};

export type VkContactWithClient = VkContact & {
  wholesaleClient?: WholesaleClient;
};

export type VkMessageWithContact = VkMessage & {
  contact?: VkContact;
};
