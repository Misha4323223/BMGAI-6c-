import { type User, type InsertUser, type Message, type InsertMessage, type MessageWithUser, type ConversationSummary, type InsertSummary, type Task, type InsertTask, type TaskWithUsers, type DesignMode, type InsertDesignMode, type WholesaleClient, type InsertWholesaleClient, type WholesaleClientWithUser, type VkMessage, type InsertVkMessage, type VkContact, type InsertVkContact, type VkContactWithClient, type VkMessageWithContact, type VkIntegrationSettings, type InsertVkIntegrationSettings, users, messages, conversationSummaries, tasks, designModes, wholesaleClients, vkMessages, vkContacts, vkIntegrationSettings } from "@shared/schema";
import { randomUUID } from "crypto";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { eq, desc, and, sql } from "drizzle-orm";

export interface IStorage {
  // User operations
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  updateUserOnlineStatus(id: string, isOnline: boolean): Promise<void>;
  updateUserInteractions(id: string): Promise<void>;
  getAllUsers(): Promise<User[]>;
  
  // Message operations
  createMessage(message: InsertMessage): Promise<Message>;
  getMessage(id: string): Promise<Message | undefined>;
  getMessages(limit?: number, chatType?: string, userId?: string): Promise<MessageWithUser[]>;
  updateMessage(id: string, updates: Partial<InsertMessage>): Promise<void>;
  updateMessageTyping(userId: string, isTyping: boolean): Promise<void>;
  deleteTypingMessages(): Promise<void>;
  clearAll(): Promise<void>;
  clearMessagesByChatType(chatType: string, userId?: string): Promise<void>;
  
  // AI Memory operations
  getMessageCount(chatType: string, userId?: string): Promise<number>;
  createSummary(summary: InsertSummary): Promise<ConversationSummary>;
  getSummaries(chatType: string, userId?: string, limit?: number): Promise<ConversationSummary[]>;
  getMessagesForSummary(chatType: string, startIndex: number, endIndex: number, userId?: string): Promise<MessageWithUser[]>;
  getLastSummaryIndex(chatType: string, userId?: string): Promise<number>;
  
  // Task operations
  createTask(task: InsertTask): Promise<Task>;
  getTasks(chatType?: string, userId?: string): Promise<TaskWithUsers[]>;
  getTask(id: string): Promise<TaskWithUsers | undefined>;
  updateTask(id: string, updates: Partial<InsertTask>): Promise<Task>;
  deleteTask(id: string): Promise<void>;
  getTasksByStatus(status: string, chatType?: string): Promise<TaskWithUsers[]>;
  getTasksByAssignee(assigneeId: string, chatType?: string): Promise<TaskWithUsers[]>;
  
  // Design mode operations
  getDesignMode(userId: string): Promise<DesignMode | undefined>;
  setDesignMode(userId: string, mode: "concept" | "prints"): Promise<DesignMode>;
  
  // Wholesale client operations
  createClient(client: InsertWholesaleClient): Promise<WholesaleClient>;
  getClient(id: string): Promise<WholesaleClientWithUser | undefined>;
  getClients(limit?: number, filters?: {
    status?: string;
    region?: string;
    businessType?: string;
    search?: string;
  }): Promise<WholesaleClientWithUser[]>;
  updateClient(id: string, updates: Partial<InsertWholesaleClient>): Promise<WholesaleClient>;
  deleteClient(id: string): Promise<void>;
  deleteAllClients(): Promise<void>;
  getClientsByTag(tag: string): Promise<WholesaleClientWithUser[]>;
  searchClientsByUrl(url: string): Promise<WholesaleClient | undefined>;
  
  // VK operations
  // VK Messages
  createVkMessage(message: InsertVkMessage): Promise<VkMessage>;
  getVkMessages(limit?: number, vkUserId?: number): Promise<VkMessageWithContact[]>;
  getVkMessage(id: string): Promise<VkMessage | undefined>;
  updateVkMessage(id: string, updates: Partial<InsertVkMessage>): Promise<void>;
  deleteVkMessage(id: string): Promise<void>;
  getVkMessageByMessageId(vkMessageId: number): Promise<VkMessage | undefined>;
  getVkMessageCountByUserId(vkUserId: number): Promise<number>;
  getUnreadVkMessages(): Promise<VkMessageWithContact[]>;
  getHotLeadMessages(): Promise<VkMessageWithContact[]>;
  
  // VK Contacts
  createVkContact(contact: InsertVkContact): Promise<VkContact>;
  getVkContacts(limit?: number): Promise<VkContactWithClient[]>;
  getVkContact(vkUserId: number): Promise<VkContactWithClient | undefined>;
  updateVkContact(vkUserId: number, updates: Partial<InsertVkContact>): Promise<void>;
  deleteVkContact(vkUserId: number): Promise<void>;
  getVkContactsByLeadStatus(status: string): Promise<VkContactWithClient[]>;
  
  // VK Integration Settings
  createVkIntegrationSettings(settings: InsertVkIntegrationSettings): Promise<VkIntegrationSettings>;
  getVkIntegrationSettings(userId: string): Promise<VkIntegrationSettings | undefined>;
  updateVkIntegrationSettings(userId: string, updates: Partial<InsertVkIntegrationSettings>): Promise<void>;
  deleteVkIntegrationSettings(userId: string): Promise<void>;
}

export class MemStorage implements IStorage {
  private users: Map<string, User>;
  private messages: Map<string, Message>;
  private summaries: Map<string, ConversationSummary>;
  private tasks: Map<string, Task>;
  private designModes: Map<string, DesignMode>;
  private clients: Map<string, WholesaleClient>;
  private vkMessages: Map<string, VkMessage>;
  private vkContacts: Map<number, VkContact>;
  private vkSettings: Map<string, VkIntegrationSettings>;

  constructor() {
    this.users = new Map();
    this.messages = new Map();
    this.summaries = new Map();
    this.tasks = new Map();
    this.designModes = new Map();
    this.clients = new Map();
    this.vkMessages = new Map();
    this.vkContacts = new Map();
    this.vkSettings = new Map();
  }

  async getUser(id: string): Promise<User | undefined> {
    return this.users.get(id);
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    return Array.from(this.users.values()).find(
      (user) => user.username === username,
    );
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const id = randomUUID();
    const user: User = { 
      ...insertUser, 
      id,
      lastSeen: new Date(),
      avatar: insertUser.avatar || null,
      isOnline: insertUser.isOnline || false,
      favoriteStyles: insertUser.favoriteStyles || null,
      communicationStyle: insertUser.communicationStyle || "standard",
      totalInteractions: 0,
    };
    this.users.set(id, user);
    return user;
  }

  async updateUserOnlineStatus(id: string, isOnline: boolean): Promise<void> {
    const user = this.users.get(id);
    if (user) {
      user.isOnline = isOnline;
      user.lastSeen = new Date();
      this.users.set(id, user);
    }
  }

  async updateUserInteractions(id: string): Promise<void> {
    const user = this.users.get(id);
    if (user) {
      user.totalInteractions = (user.totalInteractions || 0) + 1;
      this.users.set(id, user);
    }
  }

  async getAllUsers(): Promise<User[]> {
    return Array.from(this.users.values());
  }

  async createMessage(insertMessage: InsertMessage): Promise<Message> {
    const id = randomUUID();
    const message: Message = {
      ...insertMessage,
      id,
      timestamp: new Date(),
      userId: insertMessage.userId || null,
      isAI: insertMessage.isAI || false,
      isTyping: insertMessage.isTyping || false,
      chatType: insertMessage.chatType || "general",
      privateChatUserId: insertMessage.privateChatUserId || null,
      attachments: insertMessage.attachments || null,
      attachmentTypes: insertMessage.attachmentTypes || null,
      attachmentNames: insertMessage.attachmentNames || null,
      originalImageUrl: insertMessage.originalImageUrl || null,
      editPrompt: insertMessage.editPrompt || null,
    };
    this.messages.set(id, message);
    return message;
  }

  async getMessage(id: string): Promise<Message | undefined> {
    return this.messages.get(id);
  }

  async getMessages(limit: number = 50, chatType: string = "general", userId?: string): Promise<MessageWithUser[]> {
    let messages = Array.from(this.messages.values())
      .filter(msg => !msg.isTyping)
      .filter(msg => {
        if (chatType === "private") {
          return msg.chatType === "private" && msg.privateChatUserId === userId;
        } else if (chatType === "design") {
          return msg.chatType === "design";
        } else if (chatType === "wholesale") {
          return msg.chatType === "wholesale";
        }
        return msg.chatType === "general" || msg.chatType === null;
      })
      .sort((a, b) => (a.timestamp?.getTime() || 0) - (b.timestamp?.getTime() || 0))
      .slice(-limit);

    return messages.map(message => ({
      ...message,
      user: message.userId ? this.users.get(message.userId) : undefined,
    }));
  }

  async updateMessage(id: string, updates: Partial<InsertMessage>): Promise<void> {
    const message = this.messages.get(id);
    if (message) {
      const updatedMessage = { ...message, ...updates };
      this.messages.set(id, updatedMessage);
    }
  }

  async updateMessageTyping(userId: string, isTyping: boolean): Promise<void> {
    // Remove existing typing messages for this user
    const messagesToDelete: string[] = [];
    this.messages.forEach((message, id) => {
      if (message.userId === userId && message.isTyping) {
        messagesToDelete.push(id);
      }
    });
    messagesToDelete.forEach(id => this.messages.delete(id));

    // Add new typing message if typing
    if (isTyping) {
      const id = randomUUID();
      const message: Message = {
        id,
        content: "",
        userId,
        isAI: false,
        timestamp: new Date(),
        isTyping: true,
        chatType: "general",
        privateChatUserId: null,
        attachments: null,
        attachmentTypes: null,
        attachmentNames: null,
        originalImageUrl: null,
        editPrompt: null,
      };
      this.messages.set(id, message);
    }
  }

  async deleteTypingMessages(): Promise<void> {
    const messagesToDelete: string[] = [];
    this.messages.forEach((message, id) => {
      if (message.isTyping) {
        messagesToDelete.push(id);
      }
    });
    messagesToDelete.forEach(id => this.messages.delete(id));
  }

  // Helper method to clear all data
  async clearAll(): Promise<void> {
    this.users.clear();
    this.messages.clear();
  }

  // Clear messages by chat type
  async clearMessagesByChatType(chatType: string, userId?: string): Promise<void> {
    const messagesToDelete: string[] = [];
    this.messages.forEach((message, id) => {
      if (chatType === "private") {
        if (message.chatType === "private" && message.privateChatUserId === userId) {
          messagesToDelete.push(id);
        }
      } else if (chatType === "design") {
        if (message.chatType === "design") {
          messagesToDelete.push(id);
        }
      } else if (chatType === "wholesale") {
        if (message.chatType === "wholesale") {
          messagesToDelete.push(id);
        }
      } else if (chatType === "general") {
        if (message.chatType === "general" || message.chatType === null) {
          messagesToDelete.push(id);
        }
      }
    });
    messagesToDelete.forEach(id => this.messages.delete(id));
  }

  // AI Memory operations (simple in-memory implementation)
  async getMessageCount(chatType: string, userId?: string): Promise<number> {
    let count = 0;
    this.messages.forEach(message => {
      if (chatType === "private" && userId) {
        if (message.chatType === "private" && message.privateChatUserId === userId && !message.isTyping) {
          count++;
        }
      } else if (chatType === "general") {
        if ((message.chatType === "general" || message.chatType === null) && !message.isTyping) {
          count++;
        }
      }
    });
    return count;
  }

  async createSummary(insertSummary: InsertSummary): Promise<ConversationSummary> {
    const id = randomUUID();
    const summary: ConversationSummary = {
      ...insertSummary,
      id,
      userId: insertSummary.userId || null,
      createdAt: new Date(),
    };
    this.summaries.set(id, summary);
    return summary;
  }

  async getSummaries(chatType: string, userId?: string, limit: number = 10): Promise<ConversationSummary[]> {
    const filtered: ConversationSummary[] = [];
    this.summaries.forEach(summary => {
      if (chatType === "private" && userId) {
        if (summary.chatType === "private" && summary.userId === userId) {
          filtered.push(summary);
        }
      } else if (chatType === "general") {
        if (summary.chatType === "general") {
          filtered.push(summary);
        }
      }
    });
    return filtered.sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0)).slice(0, limit);
  }

  async getMessagesForSummary(chatType: string, startIndex: number, endIndex: number, userId?: string): Promise<MessageWithUser[]> {
    // Simple implementation - return all messages in range 
    const allMessages = Array.from(this.messages.values())
      .filter(message => {
        if (chatType === "private" && userId) {
          return message.chatType === "private" && message.privateChatUserId === userId && !message.isTyping;
        } else {
          return (message.chatType === "general" || message.chatType === null) && !message.isTyping;
        }
      })
      .sort((a, b) => a.timestamp!.getTime() - b.timestamp!.getTime())
      .slice(startIndex, endIndex + 1);

    return allMessages.map(message => ({ ...message, user: undefined }));
  }

  async getLastSummaryIndex(chatType: string, userId?: string): Promise<number> {
    const summaries = await this.getSummaries(chatType, userId, 1);
    return summaries.length > 0 ? summaries[0].endMessageIndex : 0;
  }

  // Task operations
  async createTask(insertTask: InsertTask): Promise<Task> {
    const id = randomUUID();
    const task: Task = {
      ...insertTask,
      id,
      title: insertTask.title,
      description: insertTask.description || null,
      status: insertTask.status || "pending",
      priority: insertTask.priority || "medium",
      assignedTo: insertTask.assignedTo || null,
      createdBy: insertTask.createdBy,
      dueDate: insertTask.dueDate ? new Date(insertTask.dueDate) : null,
      createdAt: new Date(),
      updatedAt: new Date(),
      relatedMessageId: insertTask.relatedMessageId || null,
      chatType: insertTask.chatType || "general",
    };
    this.tasks.set(id, task);
    return task;
  }

  async getTasks(chatType?: string, userId?: string): Promise<TaskWithUsers[]> {
    const tasksList = Array.from(this.tasks.values());
    const filtered = tasksList.filter(task => {
      if (chatType && task.chatType !== chatType) return false;
      if (userId && task.assignedTo !== userId && task.createdBy !== userId) return false;
      return true;
    });

    return filtered.map(task => ({
      ...task,
      assignedToUser: task.assignedTo ? this.users.get(task.assignedTo) : undefined,
      createdByUser: task.createdBy ? this.users.get(task.createdBy) : undefined,
    }));
  }

  async getTask(id: string): Promise<TaskWithUsers | undefined> {
    const task = this.tasks.get(id);
    if (!task) return undefined;

    return {
      ...task,
      assignedToUser: task.assignedTo ? this.users.get(task.assignedTo) : undefined,
      createdByUser: task.createdBy ? this.users.get(task.createdBy) : undefined,
    };
  }

  async updateTask(id: string, updates: Partial<InsertTask>): Promise<Task> {
    const task = this.tasks.get(id);
    if (!task) throw new Error("Task not found");

    const updatedTask: Task = {
      ...task,
      ...updates,
      updatedAt: new Date(),
      dueDate: updates.dueDate ? new Date(updates.dueDate) : task.dueDate,
    };
    this.tasks.set(id, updatedTask);
    return updatedTask;
  }

  async deleteTask(id: string): Promise<void> {
    this.tasks.delete(id);
  }

  async getTasksByStatus(status: string, chatType?: string): Promise<TaskWithUsers[]> {
    const tasksList = Array.from(this.tasks.values());
    const filtered = tasksList.filter(task => {
      if (task.status !== status) return false;
      if (chatType && task.chatType !== chatType) return false;
      return true;
    });

    return filtered.map(task => ({
      ...task,
      assignedToUser: task.assignedTo ? this.users.get(task.assignedTo) : undefined,
      createdByUser: task.createdBy ? this.users.get(task.createdBy) : undefined,
    }));
  }

  async getTasksByAssignee(assigneeId: string, chatType?: string): Promise<TaskWithUsers[]> {
    const tasksList = Array.from(this.tasks.values());
    const filtered = tasksList.filter(task => {
      if (task.assignedTo !== assigneeId) return false;
      if (chatType && task.chatType !== chatType) return false;
      return true;
    });

    return filtered.map(task => ({
      ...task,
      assignedToUser: task.assignedTo ? this.users.get(task.assignedTo) : undefined,
      createdByUser: task.createdBy ? this.users.get(task.createdBy) : undefined,
    }));
  }

  async getDesignMode(userId: string): Promise<DesignMode | undefined> {
    return this.designModes.get(userId);
  }

  async setDesignMode(userId: string, mode: "concept" | "prints"): Promise<DesignMode> {
    const designMode: DesignMode = {
      id: randomUUID(),
      userId,
      mode,
      updatedAt: new Date(),
    };
    this.designModes.set(userId, designMode);
    return designMode;
  }

  // Wholesale client operations for Memory Storage
  async createClient(insertClient: InsertWholesaleClient): Promise<WholesaleClient> {
    const id = randomUUID();
    const client: WholesaleClient = {
      ...insertClient,
      id,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastContact: insertClient.lastContact ? new Date(insertClient.lastContact) : null,
      addedBy: insertClient.addedBy || null,
      socialMedia: insertClient.socialMedia || null,
      productCategories: insertClient.productCategories || null,
      aiTags: insertClient.aiTags || null,
    };
    this.clients.set(id, client);
    return client;
  }

  async getClient(id: string): Promise<WholesaleClientWithUser | undefined> {
    const client = this.clients.get(id);
    if (!client) return undefined;

    return {
      ...client,
      addedByUser: client.addedBy ? this.users.get(client.addedBy) : undefined,
    };
  }

  async getClients(
    limit: number = 100,
    filters?: {
      status?: string;
      region?: string;
      businessType?: string;
      search?: string;
    }
  ): Promise<WholesaleClientWithUser[]> {
    let clientsList = Array.from(this.clients.values());

    // Apply filters
    if (filters) {
      if (filters.status) {
        clientsList = clientsList.filter(client => client.status === filters.status);
      }
      if (filters.region) {
        clientsList = clientsList.filter(client => client.region === filters.region);
      }
      if (filters.businessType) {
        clientsList = clientsList.filter(client => client.businessType === filters.businessType);
      }
      if (filters.search) {
        const searchLower = filters.search.toLowerCase();
        clientsList = clientsList.filter(client =>
          client.companyName.toLowerCase().includes(searchLower) ||
          client.contactEmail?.toLowerCase().includes(searchLower) ||
          client.website?.toLowerCase().includes(searchLower)
        );
      }
    }

    // Sort by updatedAt desc and limit
    clientsList = clientsList
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, limit);

    return clientsList.map(client => ({
      ...client,
      addedByUser: client.addedBy ? this.users.get(client.addedBy) : undefined,
    }));
  }

  async updateClient(id: string, updates: Partial<InsertWholesaleClient>): Promise<WholesaleClient> {
    const client = this.clients.get(id);
    if (!client) throw new Error("Client not found");

    const updatedClient: WholesaleClient = {
      ...client,
      ...updates,
      updatedAt: new Date(),
      lastContact: updates.lastContact ? new Date(updates.lastContact) : client.lastContact,
    };
    this.clients.set(id, updatedClient);
    return updatedClient;
  }

  async deleteClient(id: string): Promise<void> {
    this.clients.delete(id);
  }

  async deleteAllClients(): Promise<void> {
    this.clients.clear();
  }

  async getClientsByTag(tag: string): Promise<WholesaleClientWithUser[]> {
    const clientsList = Array.from(this.clients.values());
    const filtered = clientsList.filter(client =>
      client.aiTags?.includes(tag)
    );

    return filtered.map(client => ({
      ...client,
      addedByUser: client.addedBy ? this.users.get(client.addedBy) : undefined,
    }));
  }

  async searchClientsByUrl(url: string): Promise<WholesaleClient | undefined> {
    const clientsList = Array.from(this.clients.values());
    return clientsList.find(client => client.sourceUrl === url || client.website === url);
  }

  // VK Messages operations
  async createVkMessage(message: InsertVkMessage): Promise<VkMessage> {
    const id = randomUUID();
    const vkMessage: VkMessage = {
      ...message,
      id,
      createdAt: new Date(),
    };
    this.vkMessages.set(id, vkMessage);
    return vkMessage;
  }

  async getVkMessages(limit: number = 50, vkUserId?: number): Promise<VkMessageWithContact[]> {
    let messages = Array.from(this.vkMessages.values());
    
    if (vkUserId) {
      messages = messages.filter(msg => msg.vkUserId === vkUserId);
    }
    
    messages = messages
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0))
      .slice(0, limit);

    return messages.map(message => ({
      ...message,
      contact: this.vkContacts.get(message.vkUserId),
    }));
  }

  async getVkMessage(id: string): Promise<VkMessage | undefined> {
    return this.vkMessages.get(id);
  }

  async updateVkMessage(id: string, updates: Partial<InsertVkMessage>): Promise<void> {
    const message = this.vkMessages.get(id);
    if (message) {
      const updatedMessage = { ...message, ...updates };
      this.vkMessages.set(id, updatedMessage);
    }
  }

  async deleteVkMessage(id: string): Promise<void> {
    this.vkMessages.delete(id);
  }

  async getVkMessageByMessageId(vkMessageId: number): Promise<VkMessage | undefined> {
    return Array.from(this.vkMessages.values()).find(m => m.vkMessageId === vkMessageId);
  }

  async getVkMessageCountByUserId(vkUserId: number): Promise<number> {
    return Array.from(this.vkMessages.values()).filter(m => m.vkUserId === vkUserId).length;
  }

  async getUnreadVkMessages(): Promise<VkMessageWithContact[]> {
    const messages = Array.from(this.vkMessages.values())
      .filter(msg => !msg.isRead)
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));

    return messages.map(message => ({
      ...message,
      contact: this.vkContacts.get(message.vkUserId),
    }));
  }

  async getHotLeadMessages(): Promise<VkMessageWithContact[]> {
    const messages = Array.from(this.vkMessages.values())
      .filter(msg => msg.leadScore && msg.leadScore >= 70)
      .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));

    return messages.map(message => ({
      ...message,
      contact: this.vkContacts.get(message.vkUserId),
    }));
  }

  // VK Contacts operations
  async createVkContact(contact: InsertVkContact): Promise<VkContact> {
    const vkContact: VkContact = {
      ...contact,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.vkContacts.set(contact.vkUserId, vkContact);
    return vkContact;
  }

  async getVkContacts(limit: number = 50): Promise<VkContactWithClient[]> {
    const contacts = Array.from(this.vkContacts.values())
      .sort((a, b) => (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0))
      .slice(0, limit);

    return contacts.map(contact => ({
      ...contact,
      client: Array.from(this.clients.values()).find(client => 
        client.socialMedia?.some(social => social.includes(contact.vkUserId.toString()))
      ),
    }));
  }

  async getVkContact(vkUserId: number): Promise<VkContactWithClient | undefined> {
    const contact = this.vkContacts.get(vkUserId);
    if (!contact) return undefined;

    return {
      ...contact,
      client: Array.from(this.clients.values()).find(client => 
        client.socialMedia?.some(social => social.includes(vkUserId.toString()))
      ),
    };
  }

  async updateVkContact(vkUserId: number, updates: Partial<InsertVkContact>): Promise<void> {
    const contact = this.vkContacts.get(vkUserId);
    if (contact) {
      const updatedContact = { 
        ...contact, 
        ...updates, 
        updatedAt: new Date() 
      };
      this.vkContacts.set(vkUserId, updatedContact);
    }
  }

  async deleteVkContact(vkUserId: number): Promise<void> {
    this.vkContacts.delete(vkUserId);
  }

  async getVkContactsByLeadStatus(status: string): Promise<VkContactWithClient[]> {
    const contacts = Array.from(this.vkContacts.values())
      .filter(contact => contact.leadStatus === status)
      .sort((a, b) => (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0));

    return contacts.map(contact => ({
      ...contact,
      client: Array.from(this.clients.values()).find(client => 
        client.socialMedia?.some(social => social.includes(contact.vkUserId.toString()))
      ),
    }));
  }

  // VK Integration Settings operations
  async createVkIntegrationSettings(settings: InsertVkIntegrationSettings): Promise<VkIntegrationSettings> {
    const vkSettings: VkIntegrationSettings = {
      ...settings,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.vkSettings.set(settings.userId, vkSettings);
    return vkSettings;
  }

  async getVkIntegrationSettings(userId: string): Promise<VkIntegrationSettings | undefined> {
    return this.vkSettings.get(userId);
  }

  async updateVkIntegrationSettings(userId: string, updates: Partial<InsertVkIntegrationSettings>): Promise<void> {
    const settings = this.vkSettings.get(userId);
    if (settings) {
      const updatedSettings = { 
        ...settings, 
        ...updates, 
        updatedAt: new Date() 
      };
      this.vkSettings.set(userId, updatedSettings);
    }
  }

  async deleteVkIntegrationSettings(userId: string): Promise<void> {
    this.vkSettings.delete(userId);
  }
}

// PostgreSQL Storage Implementation
export class PostgresStorage implements IStorage {
  private db: ReturnType<typeof drizzle>;

  constructor() {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL environment variable is required");
    }
    const sql = neon(process.env.DATABASE_URL);
    this.db = drizzle(sql);
  }

  async getUser(id: string): Promise<User | undefined> {
    const result = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return result[0];
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const result = await this.db.select().from(users).where(eq(users.username, username)).limit(1);
    return result[0];
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const result = await this.db.insert(users).values(insertUser).returning();
    return result[0];
  }

  async updateUserOnlineStatus(id: string, isOnline: boolean): Promise<void> {
    await this.db.update(users)
      .set({ isOnline, lastSeen: new Date() })
      .where(eq(users.id, id));
  }

  async updateUserInteractions(id: string): Promise<void> {
    await this.db.update(users).set({ 
      totalInteractions: sql`${users.totalInteractions} + 1`
    }).where(eq(users.id, id));
  }

  async getAllUsers(): Promise<User[]> {
    return await this.db.select().from(users);
  }

  async createMessage(insertMessage: InsertMessage): Promise<Message> {
    const result = await this.db.insert(messages).values(insertMessage).returning();
    return result[0];
  }

  async getMessage(id: string): Promise<Message | undefined> {
    const result = await this.db
      .select()
      .from(messages)
      .where(eq(messages.id, id))
      .limit(1);
    
    return result[0] || undefined;
  }

  async getMessages(limit: number = 50, chatType: string = "general", userId?: string): Promise<MessageWithUser[]> {
    let baseQuery = this.db
      .select({
        id: messages.id,
        content: messages.content,
        userId: messages.userId,
        isAI: messages.isAI,
        timestamp: messages.timestamp,
        isTyping: messages.isTyping,
        chatType: messages.chatType,
        privateChatUserId: messages.privateChatUserId,
        attachments: messages.attachments,
        attachmentTypes: messages.attachmentTypes,
        attachmentNames: messages.attachmentNames,
        originalImageUrl: messages.originalImageUrl,
        editPrompt: messages.editPrompt,
        user: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          avatar: users.avatar,
          isOnline: users.isOnline,
          lastSeen: users.lastSeen,
        }
      })
      .from(messages)
      .leftJoin(users, eq(messages.userId, users.id));

    let conditions = [eq(messages.isTyping, false)];

    if (chatType === "private" && userId) {
      conditions.push(eq(messages.chatType, "private"));
      conditions.push(eq(messages.privateChatUserId, userId));
    } else if (chatType === "design") {
      conditions.push(eq(messages.chatType, "design"));
    } else if (chatType === "wholesale") {
      conditions.push(eq(messages.chatType, "wholesale"));
    } else {
      conditions.push(eq(messages.chatType, "general"));
    }

    const result = await baseQuery
      .where(and(...conditions))
      .orderBy(desc(messages.timestamp))
      .limit(limit);

    return result.reverse().map(row => ({
      id: row.id,
      content: row.content,
      userId: row.userId,
      isAI: row.isAI,
      timestamp: row.timestamp,
      isTyping: row.isTyping,
      chatType: row.chatType,
      privateChatUserId: row.privateChatUserId,
      attachments: row.attachments,
      attachmentTypes: row.attachmentTypes,
      attachmentNames: row.attachmentNames,
      originalImageUrl: row.originalImageUrl,
      editPrompt: row.editPrompt,
      user: row.user?.id ? row.user as User : undefined
    }));
  }

  async updateMessage(id: string, updates: Partial<InsertMessage>): Promise<void> {
    await this.db.update(messages)
      .set(updates)
      .where(eq(messages.id, id));
  }

  async updateMessageTyping(userId: string, isTyping: boolean): Promise<void> {
    // Remove existing typing messages for this user
    await this.db.delete(messages).where(and(
      eq(messages.userId, userId),
      eq(messages.isTyping, true)
    ));

    // Add new typing message if typing
    if (isTyping) {
      await this.db.insert(messages).values({
        content: "",
        userId,
        isAI: false,
        isTyping: true,
        chatType: "general",
        privateChatUserId: null,
      });
    }
  }

  async deleteTypingMessages(): Promise<void> {
    await this.db.delete(messages).where(eq(messages.isTyping, true));
  }

  async clearAll(): Promise<void> {
    await this.db.delete(messages);
    await this.db.delete(users);
  }

  async clearMessagesByChatType(chatType: string, userId?: string): Promise<void> {
    if (chatType === "private" && userId) {
      await this.db.delete(messages).where(and(
        eq(messages.chatType, "private"),
        eq(messages.privateChatUserId, userId)
      ));
    } else if (chatType === "design") {
      await this.db.delete(messages).where(eq(messages.chatType, "design"));
    } else if (chatType === "wholesale") {
      await this.db.delete(messages).where(eq(messages.chatType, "wholesale"));
    } else if (chatType === "general") {
      await this.db.delete(messages).where(eq(messages.chatType, "general"));
    }
  }

  // AI Memory operations for PostgreSQL
  async getMessageCount(chatType: string, userId?: string): Promise<number> {
    let conditions = [eq(messages.isTyping, false)];
    
    if (chatType === "private" && userId) {
      conditions.push(eq(messages.chatType, "private"));
      conditions.push(eq(messages.privateChatUserId, userId));
    } else if (chatType === "design") {
      conditions.push(eq(messages.chatType, "design"));
    } else {
      conditions.push(eq(messages.chatType, "general"));
    }

    const result = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(messages)
      .where(and(...conditions));

    return Number(result[0]?.count || 0);
  }

  async createSummary(insertSummary: InsertSummary): Promise<ConversationSummary> {
    const result = await this.db.insert(conversationSummaries).values({
      ...insertSummary,
      userId: insertSummary.userId || null
    }).returning();
    return result[0];
  }

  async getSummaries(chatType: string, userId?: string, limit: number = 10): Promise<ConversationSummary[]> {
    let conditions = [eq(conversationSummaries.chatType, chatType)];
    
    if (chatType === "private" && userId) {
      conditions.push(eq(conversationSummaries.userId, userId));
    }

    return await this.db
      .select()
      .from(conversationSummaries)
      .where(and(...conditions))
      .orderBy(desc(conversationSummaries.createdAt))
      .limit(limit);
  }

  async getMessagesForSummary(chatType: string, startIndex: number, endIndex: number, userId?: string): Promise<MessageWithUser[]> {
    let baseQuery = this.db
      .select({
        id: messages.id,
        content: messages.content,
        userId: messages.userId,
        isAI: messages.isAI,
        timestamp: messages.timestamp,
        isTyping: messages.isTyping,
        chatType: messages.chatType,
        privateChatUserId: messages.privateChatUserId,
        attachments: messages.attachments,
        attachmentTypes: messages.attachmentTypes,
        attachmentNames: messages.attachmentNames,
        originalImageUrl: messages.originalImageUrl,
        editPrompt: messages.editPrompt,
        user: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          avatar: users.avatar,
          isOnline: users.isOnline,
          lastSeen: users.lastSeen,
        }
      })
      .from(messages)
      .leftJoin(users, eq(messages.userId, users.id));

    let conditions = [eq(messages.isTyping, false)];

    if (chatType === "private" && userId) {
      conditions.push(eq(messages.chatType, "private"));
      conditions.push(eq(messages.privateChatUserId, userId));
    } else if (chatType === "design") {
      conditions.push(eq(messages.chatType, "design"));
    } else {
      conditions.push(eq(messages.chatType, "general"));
    }

    const result = await baseQuery
      .where(and(...conditions))
      .orderBy(messages.timestamp)
      .offset(startIndex)
      .limit(endIndex - startIndex + 1);

    return result.map(row => ({
      id: row.id,
      content: row.content,
      userId: row.userId,
      isAI: row.isAI,
      timestamp: row.timestamp,
      isTyping: row.isTyping,
      chatType: row.chatType,
      privateChatUserId: row.privateChatUserId,
      attachments: row.attachments,
      attachmentTypes: row.attachmentTypes,
      attachmentNames: row.attachmentNames,
      originalImageUrl: row.originalImageUrl,
      editPrompt: row.editPrompt,
      user: row.user?.id ? row.user as User : undefined
    }));
  }

  async getLastSummaryIndex(chatType: string, userId?: string): Promise<number> {
    const summaries = await this.getSummaries(chatType, userId, 1);
    return summaries.length > 0 ? summaries[0].endMessageIndex : 0;
  }

  // Task operations for PostgreSQL
  async createTask(insertTask: InsertTask): Promise<Task> {
    const result = await this.db.insert(tasks).values({
      ...insertTask,
      dueDate: insertTask.dueDate ? new Date(insertTask.dueDate) : null,
    }).returning();
    return result[0];
  }

  async getTasks(chatType?: string, userId?: string): Promise<TaskWithUsers[]> {
    let conditions: any[] = [];
    
    if (chatType) {
      conditions.push(eq(tasks.chatType, chatType));
    }
    
    if (userId) {
      conditions.push(
        sql`(${tasks.assignedTo} = ${userId} OR ${tasks.createdBy} = ${userId})`
      );
    }

    const result = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        assignedTo: tasks.assignedTo,
        createdBy: tasks.createdBy,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        relatedMessageId: tasks.relatedMessageId,
        chatType: tasks.chatType,
        assignedToUser: {
          id: sql`assigned_user.id`,
          username: sql`assigned_user.username`,
          displayName: sql`assigned_user.display_name`,
          role: sql`assigned_user.role`,
          avatar: sql`assigned_user.avatar`,
          isOnline: sql`assigned_user.is_online`,
          lastSeen: sql`assigned_user.last_seen`,
        },
        createdByUser: {
          id: sql`created_user.id`,
          username: sql`created_user.username`,
          displayName: sql`created_user.display_name`,
          role: sql`created_user.role`,
          avatar: sql`created_user.avatar`,
          isOnline: sql`created_user.is_online`,
          lastSeen: sql`created_user.last_seen`,
        }
      })
      .from(tasks)
      .leftJoin(sql`${users} as assigned_user`, eq(tasks.assignedTo, sql`assigned_user.id`))
      .leftJoin(sql`${users} as created_user`, eq(tasks.createdBy, sql`created_user.id`))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(tasks.createdAt));

    return result.map(row => ({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      assignedTo: row.assignedTo,
      createdBy: row.createdBy,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      relatedMessageId: row.relatedMessageId,
      chatType: row.chatType,
      assignedToUser: row.assignedToUser.id ? row.assignedToUser as User : undefined,
      createdByUser: row.createdByUser.id ? row.createdByUser as User : undefined,
    }));
  }

  async getTask(id: string): Promise<TaskWithUsers | undefined> {
    const result = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        assignedTo: tasks.assignedTo,
        createdBy: tasks.createdBy,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        relatedMessageId: tasks.relatedMessageId,
        chatType: tasks.chatType,
        assignedToUser: {
          id: sql`assigned_user.id`,
          username: sql`assigned_user.username`,
          displayName: sql`assigned_user.display_name`,
          role: sql`assigned_user.role`,
          avatar: sql`assigned_user.avatar`,
          isOnline: sql`assigned_user.is_online`,
          lastSeen: sql`assigned_user.last_seen`,
        },
        createdByUser: {
          id: sql`created_user.id`,
          username: sql`created_user.username`,
          displayName: sql`created_user.display_name`,
          role: sql`created_user.role`,
          avatar: sql`created_user.avatar`,
          isOnline: sql`created_user.is_online`,
          lastSeen: sql`created_user.last_seen`,
        }
      })
      .from(tasks)
      .leftJoin(sql`${users} as assigned_user`, eq(tasks.assignedTo, sql`assigned_user.id`))
      .leftJoin(sql`${users} as created_user`, eq(tasks.createdBy, sql`created_user.id`))
      .where(eq(tasks.id, id))
      .limit(1);

    if (result.length === 0) return undefined;

    const row = result[0];
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      assignedTo: row.assignedTo,
      createdBy: row.createdBy,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      relatedMessageId: row.relatedMessageId,
      chatType: row.chatType,
      assignedToUser: row.assignedToUser.id ? row.assignedToUser as User : undefined,
      createdByUser: row.createdByUser.id ? row.createdByUser as User : undefined,
    };
  }

  async updateTask(id: string, updates: Partial<InsertTask>): Promise<Task> {
    const result = await this.db
      .update(tasks)
      .set({
        ...updates,
        updatedAt: new Date(),
        dueDate: updates.dueDate ? new Date(updates.dueDate) : undefined,
      })
      .where(eq(tasks.id, id))
      .returning();

    if (result.length === 0) throw new Error("Task not found");
    return result[0];
  }

  async deleteTask(id: string): Promise<void> {
    await this.db.delete(tasks).where(eq(tasks.id, id));
  }

  async getTasksByStatus(status: string, chatType?: string): Promise<TaskWithUsers[]> {
    let conditions = [eq(tasks.status, status)];
    
    if (chatType) {
      conditions.push(eq(tasks.chatType, chatType));
    }

    const result = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        assignedTo: tasks.assignedTo,
        createdBy: tasks.createdBy,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        relatedMessageId: tasks.relatedMessageId,
        chatType: tasks.chatType,
        assignedToUser: {
          id: sql`assigned_user.id`,
          username: sql`assigned_user.username`,
          displayName: sql`assigned_user.display_name`,
          role: sql`assigned_user.role`,
          avatar: sql`assigned_user.avatar`,
          isOnline: sql`assigned_user.is_online`,
          lastSeen: sql`assigned_user.last_seen`,
        },
        createdByUser: {
          id: sql`created_user.id`,
          username: sql`created_user.username`,
          displayName: sql`created_user.display_name`,
          role: sql`created_user.role`,
          avatar: sql`created_user.avatar`,
          isOnline: sql`created_user.is_online`,
          lastSeen: sql`created_user.last_seen`,
        }
      })
      .from(tasks)
      .leftJoin(sql`${users} as assigned_user`, eq(tasks.assignedTo, sql`assigned_user.id`))
      .leftJoin(sql`${users} as created_user`, eq(tasks.createdBy, sql`created_user.id`))
      .where(and(...conditions))
      .orderBy(desc(tasks.createdAt));

    return result.map(row => ({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      assignedTo: row.assignedTo,
      createdBy: row.createdBy,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      relatedMessageId: row.relatedMessageId,
      chatType: row.chatType,
      assignedToUser: row.assignedToUser.id ? row.assignedToUser as User : undefined,
      createdByUser: row.createdByUser.id ? row.createdByUser as User : undefined,
    }));
  }

  async getTasksByAssignee(assigneeId: string, chatType?: string): Promise<TaskWithUsers[]> {
    let conditions = [eq(tasks.assignedTo, assigneeId)];
    
    if (chatType) {
      conditions.push(eq(tasks.chatType, chatType));
    }

    const result = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        assignedTo: tasks.assignedTo,
        createdBy: tasks.createdBy,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
        relatedMessageId: tasks.relatedMessageId,
        chatType: tasks.chatType,
        assignedToUser: {
          id: sql`assigned_user.id`,
          username: sql`assigned_user.username`,
          displayName: sql`assigned_user.display_name`,
          role: sql`assigned_user.role`,
          avatar: sql`assigned_user.avatar`,
          isOnline: sql`assigned_user.is_online`,
          lastSeen: sql`assigned_user.last_seen`,
        },
        createdByUser: {
          id: sql`created_user.id`,
          username: sql`created_user.username`,
          displayName: sql`created_user.display_name`,
          role: sql`created_user.role`,
          avatar: sql`created_user.avatar`,
          isOnline: sql`created_user.is_online`,
          lastSeen: sql`created_user.last_seen`,
        }
      })
      .from(tasks)
      .leftJoin(sql`${users} as assigned_user`, eq(tasks.assignedTo, sql`assigned_user.id`))
      .leftJoin(sql`${users} as created_user`, eq(tasks.createdBy, sql`created_user.id`))
      .where(and(...conditions))
      .orderBy(desc(tasks.createdAt));

    return result.map(row => ({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      assignedTo: row.assignedTo,
      createdBy: row.createdBy,
      dueDate: row.dueDate,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      relatedMessageId: row.relatedMessageId,
      chatType: row.chatType,
      assignedToUser: row.assignedToUser.id ? row.assignedToUser as User : undefined,
      createdByUser: row.createdByUser.id ? row.createdByUser as User : undefined,
    }));
  }

  async getDesignMode(userId: string): Promise<DesignMode | undefined> {
    const result = await this.db.select().from(designModes).where(eq(designModes.userId, userId)).limit(1);
    return result[0];
  }

  async setDesignMode(userId: string, mode: "concept" | "prints"): Promise<DesignMode> {
    const existing = await this.getDesignMode(userId);
    if (existing) {
      const updated = await this.db.update(designModes)
        .set({ mode, updatedAt: new Date() })
        .where(eq(designModes.userId, userId))
        .returning();
      return updated[0];
    } else {
      const result = await this.db.insert(designModes)
        .values({ userId, mode })
        .returning();
      return result[0];
    }
  }

  // Wholesale client operations for PostgreSQL
  async createClient(insertClient: InsertWholesaleClient): Promise<WholesaleClient> {
    const result = await this.db.insert(wholesaleClients).values(insertClient).returning();
    return result[0];
  }

  async getClient(id: string): Promise<WholesaleClientWithUser | undefined> {
    const result = await this.db
      .select({
        id: wholesaleClients.id,
        companyName: wholesaleClients.companyName,
        businessType: wholesaleClients.businessType,
        website: wholesaleClients.website,
        contactEmail: wholesaleClients.contactEmail,
        contactPhone: wholesaleClients.contactPhone,
        socialMedia: wholesaleClients.socialMedia,
        productCategories: wholesaleClients.productCategories,
        region: wholesaleClients.region,
        companySize: wholesaleClients.companySize,
        estimatedVolume: wholesaleClients.estimatedVolume,
        status: wholesaleClients.status,
        foundBy: wholesaleClients.foundBy,
        sourceUrl: wholesaleClients.sourceUrl,
        aiTags: wholesaleClients.aiTags,
        notes: wholesaleClients.notes,
        lastContact: wholesaleClients.lastContact,
        createdAt: wholesaleClients.createdAt,
        updatedAt: wholesaleClients.updatedAt,
        addedBy: wholesaleClients.addedBy,
        addedByUser: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          avatar: users.avatar,
          isOnline: users.isOnline,
          lastSeen: users.lastSeen,
        }
      })
      .from(wholesaleClients)
      .leftJoin(users, eq(wholesaleClients.addedBy, users.id))
      .where(eq(wholesaleClients.id, id))
      .limit(1);

    if (!result[0]) return undefined;

    const row = result[0];
    return {
      id: row.id,
      companyName: row.companyName,
      businessType: row.businessType,
      website: row.website,
      contactEmail: row.contactEmail,
      contactPhone: row.contactPhone,
      socialMedia: row.socialMedia,
      productCategories: row.productCategories,
      region: row.region,
      companySize: row.companySize,
      estimatedVolume: row.estimatedVolume,
      status: row.status,
      foundBy: row.foundBy,
      sourceUrl: row.sourceUrl,
      aiTags: row.aiTags,
      notes: row.notes,
      lastContact: row.lastContact,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      addedBy: row.addedBy,
      addedByUser: row.addedByUser.id ? row.addedByUser as User : undefined,
    };
  }

  async getClients(
    limit: number = 100,
    filters?: {
      status?: string;
      region?: string;
      businessType?: string;
      search?: string;
    }
  ): Promise<WholesaleClientWithUser[]> {
    let conditions = [];

    if (filters) {
      if (filters.status) {
        conditions.push(eq(wholesaleClients.status, filters.status));
      }
      if (filters.region) {
        conditions.push(eq(wholesaleClients.region, filters.region));
      }
      if (filters.businessType) {
        conditions.push(eq(wholesaleClients.businessType, filters.businessType));
      }
      if (filters.search) {
        conditions.push(
          sql`(${wholesaleClients.companyName} ILIKE ${'%' + filters.search + '%'} OR 
               ${wholesaleClients.contactEmail} ILIKE ${'%' + filters.search + '%'} OR 
               ${wholesaleClients.website} ILIKE ${'%' + filters.search + '%'})`
        );
      }
    }

    const result = await this.db
      .select({
        id: wholesaleClients.id,
        companyName: wholesaleClients.companyName,
        businessType: wholesaleClients.businessType,
        website: wholesaleClients.website,
        contactEmail: wholesaleClients.contactEmail,
        contactPhone: wholesaleClients.contactPhone,
        socialMedia: wholesaleClients.socialMedia,
        productCategories: wholesaleClients.productCategories,
        region: wholesaleClients.region,
        companySize: wholesaleClients.companySize,
        estimatedVolume: wholesaleClients.estimatedVolume,
        status: wholesaleClients.status,
        foundBy: wholesaleClients.foundBy,
        sourceUrl: wholesaleClients.sourceUrl,
        aiTags: wholesaleClients.aiTags,
        notes: wholesaleClients.notes,
        lastContact: wholesaleClients.lastContact,
        createdAt: wholesaleClients.createdAt,
        updatedAt: wholesaleClients.updatedAt,
        addedBy: wholesaleClients.addedBy,
        addedByUser: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          avatar: users.avatar,
          isOnline: users.isOnline,
          lastSeen: users.lastSeen,
        }
      })
      .from(wholesaleClients)
      .leftJoin(users, eq(wholesaleClients.addedBy, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(wholesaleClients.updatedAt))
      .limit(limit);

    return result.map(row => ({
      id: row.id,
      companyName: row.companyName,
      businessType: row.businessType,
      website: row.website,
      contactEmail: row.contactEmail,
      contactPhone: row.contactPhone,
      socialMedia: row.socialMedia,
      productCategories: row.productCategories,
      region: row.region,
      companySize: row.companySize,
      estimatedVolume: row.estimatedVolume,
      status: row.status,
      foundBy: row.foundBy,
      sourceUrl: row.sourceUrl,
      aiTags: row.aiTags,
      notes: row.notes,
      lastContact: row.lastContact,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      addedBy: row.addedBy,
      addedByUser: row.addedByUser.id ? row.addedByUser as User : undefined,
    }));
  }

  async updateClient(id: string, updates: Partial<InsertWholesaleClient>): Promise<WholesaleClient> {
    const result = await this.db
      .update(wholesaleClients)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(wholesaleClients.id, id))
      .returning();
    return result[0];
  }

  async deleteClient(id: string): Promise<void> {
    await this.db.delete(wholesaleClients).where(eq(wholesaleClients.id, id));
  }

  async deleteAllClients(): Promise<void> {
    await this.db.delete(wholesaleClients);
  }

  async getClientsByTag(tag: string): Promise<WholesaleClientWithUser[]> {
    const result = await this.db
      .select({
        id: wholesaleClients.id,
        companyName: wholesaleClients.companyName,
        businessType: wholesaleClients.businessType,
        website: wholesaleClients.website,
        contactEmail: wholesaleClients.contactEmail,
        contactPhone: wholesaleClients.contactPhone,
        socialMedia: wholesaleClients.socialMedia,
        productCategories: wholesaleClients.productCategories,
        region: wholesaleClients.region,
        companySize: wholesaleClients.companySize,
        estimatedVolume: wholesaleClients.estimatedVolume,
        status: wholesaleClients.status,
        foundBy: wholesaleClients.foundBy,
        sourceUrl: wholesaleClients.sourceUrl,
        aiTags: wholesaleClients.aiTags,
        notes: wholesaleClients.notes,
        lastContact: wholesaleClients.lastContact,
        createdAt: wholesaleClients.createdAt,
        updatedAt: wholesaleClients.updatedAt,
        addedBy: wholesaleClients.addedBy,
        addedByUser: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          role: users.role,
          avatar: users.avatar,
          isOnline: users.isOnline,
          lastSeen: users.lastSeen,
        }
      })
      .from(wholesaleClients)
      .leftJoin(users, eq(wholesaleClients.addedBy, users.id))
      .where(sql`${wholesaleClients.aiTags} @> ARRAY[${tag}]`)
      .orderBy(desc(wholesaleClients.updatedAt));

    return result.map(row => ({
      id: row.id,
      companyName: row.companyName,
      businessType: row.businessType,
      website: row.website,
      contactEmail: row.contactEmail,
      contactPhone: row.contactPhone,
      socialMedia: row.socialMedia,
      productCategories: row.productCategories,
      region: row.region,
      companySize: row.companySize,
      estimatedVolume: row.estimatedVolume,
      status: row.status,
      foundBy: row.foundBy,
      sourceUrl: row.sourceUrl,
      aiTags: row.aiTags,
      notes: row.notes,
      lastContact: row.lastContact,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      addedBy: row.addedBy,
      addedByUser: row.addedByUser.id ? row.addedByUser as User : undefined,
    }));
  }

  async searchClientsByUrl(url: string): Promise<WholesaleClient | undefined> {
    const result = await this.db
      .select()
      .from(wholesaleClients)
      .where(sql`${wholesaleClients.sourceUrl} = ${url} OR ${wholesaleClients.website} = ${url}`)
      .limit(1);
    return result[0];
  }

  // VK Messages operations for PostgreSQL
  async createVkMessage(message: InsertVkMessage): Promise<VkMessage> {
    const result = await this.db.insert(vkMessages).values(message).returning();
    return result[0];
  }

  async getVkMessages(limit: number = 50, vkUserId?: number): Promise<VkMessageWithContact[]> {
    let conditions: any[] = [];
    
    if (vkUserId) {
      conditions.push(eq(vkMessages.vkUserId, vkUserId));
    }

    const result = await this.db
      .select()
      .from(vkMessages)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(vkMessages.date))
      .limit(limit);

    return result.map(row => ({
      id: row.id,
      vkMessageId: row.vkMessageId,
      vkUserId: row.vkUserId,
      text: row.text,
      date: row.date,
      isOutgoing: row.isOutgoing,
      attachments: row.attachments,
      conversationMessageId: row.conversationMessageId,
      isRead: row.isRead,
      isImportant: row.isImportant,
      leadScore: row.leadScore,
      extractedData: row.extractedData,
      aiAnalysis: row.aiAnalysis,
      syncedAt: row.syncedAt,
      contact: undefined, // Simplified for now
    }));
  }

  async getVkMessage(id: string): Promise<VkMessage | undefined> {
    const result = await this.db
      .select()
      .from(vkMessages)
      .where(eq(vkMessages.id, id))
      .limit(1);
    return result[0];
  }

  async updateVkMessage(id: string, updates: Partial<InsertVkMessage>): Promise<void> {
    await this.db
      .update(vkMessages)
      .set(updates)
      .where(eq(vkMessages.id, id));
  }

  async deleteVkMessage(id: string): Promise<void> {
    await this.db.delete(vkMessages).where(eq(vkMessages.id, id));
  }

  async getVkMessageByMessageId(vkMessageId: number): Promise<VkMessage | undefined> {
    const result = await this.db
      .select()
      .from(vkMessages)
      .where(eq(vkMessages.vkMessageId, vkMessageId))
      .limit(1);
    return result[0];
  }

  async getVkMessageCountByUserId(vkUserId: number): Promise<number> {
    const result = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(vkMessages)
      .where(eq(vkMessages.vkUserId, vkUserId));
    return result[0]?.count || 0;
  }

  async getUnreadVkMessages(): Promise<VkMessageWithContact[]> {
    const result = await this.db
      .select()
      .from(vkMessages)
      .where(eq(vkMessages.isRead, false))
      .orderBy(desc(vkMessages.date));

    return result.map(row => ({
      id: row.id,
      vkMessageId: row.vkMessageId,
      vkUserId: row.vkUserId,
      text: row.text,
      date: row.date,
      isOutgoing: row.isOutgoing,
      attachments: row.attachments,
      conversationMessageId: row.conversationMessageId,
      isRead: row.isRead,
      isImportant: row.isImportant,
      leadScore: row.leadScore,
      extractedData: row.extractedData,
      aiAnalysis: row.aiAnalysis,
      syncedAt: row.syncedAt,
      contact: undefined, // Simplified for now
    }));
  }

  async getHotLeadMessages(): Promise<VkMessageWithContact[]> {
    const result = await this.db
      .select()
      .from(vkMessages)
      .where(sql`${vkMessages.leadScore} >= 70`)
      .orderBy(desc(vkMessages.date));

    return result.map(row => ({
      id: row.id,
      vkMessageId: row.vkMessageId,
      vkUserId: row.vkUserId,
      text: row.text,
      date: row.date,
      isOutgoing: row.isOutgoing,
      attachments: row.attachments,
      conversationMessageId: row.conversationMessageId,
      isRead: row.isRead,
      isImportant: row.isImportant,
      leadScore: row.leadScore,
      extractedData: row.extractedData,
      aiAnalysis: row.aiAnalysis,
      syncedAt: row.syncedAt,
      contact: undefined, // Simplified for now
    }));
  }

  // VK Contacts operations for PostgreSQL
  async createVkContact(contact: InsertVkContact): Promise<VkContact> {
    const result = await this.db.insert(vkContacts).values(contact).returning();
    return result[0];
  }

  async getVkContacts(limit: number = 50): Promise<VkContactWithClient[]> {
    const result = await this.db
      .select()
      .from(vkContacts)
      .orderBy(desc(vkContacts.updatedAt))
      .limit(limit);

    return result.map(row => ({
      id: row.id,
      vkUserId: row.vkUserId,
      firstName: row.firstName,
      lastName: row.lastName,
      screenName: row.screenName,
      photo: row.photo,
      city: row.city,
      country: row.country,
      lastMessageDate: row.lastMessageDate,
      messageCount: row.messageCount,
      leadStatus: row.leadStatus,
      businessPotential: row.businessPotential,
      estimatedOrderValue: row.estimatedOrderValue,
      tags: row.tags,
      notes: row.notes,
      lastSyncAt: row.lastSyncAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      wholesaleClientId: row.wholesaleClientId,
      wholesaleClient: undefined, // Simplified for now - can be enhanced later
    }));
  }

  async getVkContact(vkUserId: number): Promise<VkContactWithClient | undefined> {
    const result = await this.db
      .select({
        // VK Contact fields
        id: vkContacts.id,
        vkUserId: vkContacts.vkUserId,
        firstName: vkContacts.firstName,
        lastName: vkContacts.lastName,
        screenName: vkContacts.screenName,
        photo: vkContacts.photo,
        city: vkContacts.city,
        country: vkContacts.country,
        lastMessageDate: vkContacts.lastMessageDate,
        messageCount: vkContacts.messageCount,
        leadStatus: vkContacts.leadStatus,
        businessPotential: vkContacts.businessPotential,
        estimatedOrderValue: vkContacts.estimatedOrderValue,
        tags: vkContacts.tags,
        notes: vkContacts.notes,
        lastSyncAt: vkContacts.lastSyncAt,
        createdAt: vkContacts.createdAt,
        updatedAt: vkContacts.updatedAt,
        wholesaleClientId: vkContacts.wholesaleClientId,
        // Wholesale Client fields (can be null)
        clientId: wholesaleClients.id,
        clientCompanyName: wholesaleClients.companyName,
        clientBusinessType: wholesaleClients.businessType,
        clientWebsite: wholesaleClients.website,
        clientContactEmail: wholesaleClients.contactEmail,
        clientContactPhone: wholesaleClients.contactPhone,
        clientSocialMedia: wholesaleClients.socialMedia,
        clientProductCategories: wholesaleClients.productCategories,
        clientRegion: wholesaleClients.region,
        clientCompanySize: wholesaleClients.companySize,
        clientEstimatedVolume: wholesaleClients.estimatedVolume,
        clientStatus: wholesaleClients.status,
        clientFoundBy: wholesaleClients.foundBy,
        clientSourceUrl: wholesaleClients.sourceUrl,
        clientAiTags: wholesaleClients.aiTags,
        clientNotes: wholesaleClients.notes,
        clientLastContact: wholesaleClients.lastContact,
        clientCreatedAt: wholesaleClients.createdAt,
        clientUpdatedAt: wholesaleClients.updatedAt,
        clientAddedBy: wholesaleClients.addedBy,
      })
      .from(vkContacts)
      .leftJoin(wholesaleClients, sql`${wholesaleClients.socialMedia} @> ARRAY[${vkContacts.vkUserId}::text]`)
      .where(eq(vkContacts.vkUserId, vkUserId))
      .limit(1);

    if (result.length === 0) return undefined;

    const row = result[0];
    return {
      id: row.id,
      vkUserId: row.vkUserId,
      firstName: row.firstName,
      lastName: row.lastName,
      screenName: row.screenName,
      photo: row.photo,
      city: row.city,
      country: row.country,
      lastMessageDate: row.lastMessageDate,
      messageCount: row.messageCount,
      leadStatus: row.leadStatus,
      businessPotential: row.businessPotential,
      estimatedOrderValue: row.estimatedOrderValue,
      tags: row.tags,
      notes: row.notes,
      lastSyncAt: row.lastSyncAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      wholesaleClientId: row.wholesaleClientId,
      wholesaleClient: row.clientId ? {
        id: row.clientId,
        companyName: row.clientCompanyName!,
        businessType: row.clientBusinessType!,
        website: row.clientWebsite,
        contactEmail: row.clientContactEmail,
        contactPhone: row.clientContactPhone,
        socialMedia: row.clientSocialMedia,
        productCategories: row.clientProductCategories,
        region: row.clientRegion,
        companySize: row.clientCompanySize,
        estimatedVolume: row.clientEstimatedVolume,
        status: row.clientStatus!,
        foundBy: row.clientFoundBy!,
        sourceUrl: row.clientSourceUrl,
        aiTags: row.clientAiTags,
        notes: row.clientNotes,
        lastContact: row.clientLastContact,
        createdAt: row.clientCreatedAt!,
        updatedAt: row.clientUpdatedAt!,
        addedBy: row.clientAddedBy!,
      } as WholesaleClient : undefined,
    };
  }

  async updateVkContact(vkUserId: number, updates: Partial<InsertVkContact>): Promise<void> {
    await this.db
      .update(vkContacts)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(vkContacts.vkUserId, vkUserId));
  }

  async deleteVkContact(vkUserId: number): Promise<void> {
    await this.db.delete(vkContacts).where(eq(vkContacts.vkUserId, vkUserId));
  }

  async getVkContactsByLeadStatus(status: string): Promise<VkContactWithClient[]> {
    const result = await this.db
      .select({
        // VK Contact fields
        id: vkContacts.id,
        vkUserId: vkContacts.vkUserId,
        firstName: vkContacts.firstName,
        lastName: vkContacts.lastName,
        screenName: vkContacts.screenName,
        photo: vkContacts.photo,
        city: vkContacts.city,
        country: vkContacts.country,
        lastMessageDate: vkContacts.lastMessageDate,
        messageCount: vkContacts.messageCount,
        leadStatus: vkContacts.leadStatus,
        businessPotential: vkContacts.businessPotential,
        estimatedOrderValue: vkContacts.estimatedOrderValue,
        tags: vkContacts.tags,
        notes: vkContacts.notes,
        lastSyncAt: vkContacts.lastSyncAt,
        createdAt: vkContacts.createdAt,
        updatedAt: vkContacts.updatedAt,
        wholesaleClientId: vkContacts.wholesaleClientId,
        // Wholesale Client fields (can be null)
        clientId: wholesaleClients.id,
        clientCompanyName: wholesaleClients.companyName,
        clientBusinessType: wholesaleClients.businessType,
        clientWebsite: wholesaleClients.website,
        clientContactEmail: wholesaleClients.contactEmail,
        clientContactPhone: wholesaleClients.contactPhone,
        clientSocialMedia: wholesaleClients.socialMedia,
        clientProductCategories: wholesaleClients.productCategories,
        clientRegion: wholesaleClients.region,
        clientCompanySize: wholesaleClients.companySize,
        clientEstimatedVolume: wholesaleClients.estimatedVolume,
        clientStatus: wholesaleClients.status,
        clientFoundBy: wholesaleClients.foundBy,
        clientSourceUrl: wholesaleClients.sourceUrl,
        clientAiTags: wholesaleClients.aiTags,
        clientNotes: wholesaleClients.notes,
        clientLastContact: wholesaleClients.lastContact,
        clientCreatedAt: wholesaleClients.createdAt,
        clientUpdatedAt: wholesaleClients.updatedAt,
        clientAddedBy: wholesaleClients.addedBy,
      })
      .from(vkContacts)
      .leftJoin(wholesaleClients, sql`${wholesaleClients.socialMedia} @> ARRAY[${vkContacts.vkUserId}::text]`)
      .where(eq(vkContacts.leadStatus, status))
      .orderBy(desc(vkContacts.updatedAt));

    return result.map(row => ({
      id: row.id,
      vkUserId: row.vkUserId,
      firstName: row.firstName,
      lastName: row.lastName,
      screenName: row.screenName,
      photo: row.photo,
      city: row.city,
      country: row.country,
      lastMessageDate: row.lastMessageDate,
      messageCount: row.messageCount,
      leadStatus: row.leadStatus,
      businessPotential: row.businessPotential,
      estimatedOrderValue: row.estimatedOrderValue,
      tags: row.tags,
      notes: row.notes,
      lastSyncAt: row.lastSyncAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      wholesaleClientId: row.wholesaleClientId,
      wholesaleClient: row.clientId ? {
        id: row.clientId,
        companyName: row.clientCompanyName!,
        businessType: row.clientBusinessType!,
        website: row.clientWebsite,
        contactEmail: row.clientContactEmail,
        contactPhone: row.clientContactPhone,
        socialMedia: row.clientSocialMedia,
        productCategories: row.clientProductCategories,
        region: row.clientRegion,
        companySize: row.clientCompanySize,
        estimatedVolume: row.clientEstimatedVolume,
        status: row.clientStatus!,
        foundBy: row.clientFoundBy!,
        sourceUrl: row.clientSourceUrl,
        aiTags: row.clientAiTags,
        notes: row.clientNotes,
        lastContact: row.clientLastContact,
        createdAt: row.clientCreatedAt!,
        updatedAt: row.clientUpdatedAt!,
        addedBy: row.clientAddedBy!,
      } as WholesaleClient : undefined,
    }));
  }

  // VK Integration Settings operations for PostgreSQL
  async createVkIntegrationSettings(settings: InsertVkIntegrationSettings): Promise<VkIntegrationSettings> {
    const result = await this.db.insert(vkIntegrationSettings).values(settings).returning();
    return result[0];
  }

  async getVkIntegrationSettings(userId: string): Promise<VkIntegrationSettings | undefined> {
    const result = await this.db
      .select()
      .from(vkIntegrationSettings)
      .where(eq(vkIntegrationSettings.userId, userId))
      .limit(1);
    return result[0];
  }

  async updateVkIntegrationSettings(userId: string, updates: Partial<InsertVkIntegrationSettings>): Promise<void> {
    await this.db
      .update(vkIntegrationSettings)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(vkIntegrationSettings.userId, userId));
  }

  async deleteVkIntegrationSettings(userId: string): Promise<void> {
    await this.db.delete(vkIntegrationSettings).where(eq(vkIntegrationSettings.userId, userId));
  }
}

// Use PostgreSQL storage in production or if DATABASE_URL is available
export const storage = process.env.DATABASE_URL 
  ? new PostgresStorage() 
  : new MemStorage();
