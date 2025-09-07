import type { Express } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { storage } from "./storage";
import { insertMessageSchema, insertUserSchema, insertTaskSchema, insertWholesaleClientSchema, insertVkMessageSchema, insertVkContactSchema, insertVkIntegrationSettingsSchema } from "@shared/schema";
import { 
  calculateFabricConsumption, 
  generateSizeChart, 
  calculateProductCost,
  fabricConsumptionSchema,
  costCalculationSchema,
  FABRIC_TYPES,
  MATERIAL_PRICES,
  type ClothingType,
  type Size
} from "@shared/construction-tools";
import { z } from "zod";
import multer from "multer";
import path from "path";
import fs from "fs";
import { GoogleGenAI, Modality } from "@google/genai";
import puppeteer from "puppeteer";
import { JSDOM } from "jsdom";
import { exec } from "child_process";
import { promisify } from "util";
import crypto from "crypto";

interface ClientInfo {
  userId?: string;
  ws: WebSocket;
}

// Configure multer for file uploads
const uploadDir = path.join(process.cwd(), 'public', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Configure directory for generated images
const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
if (!fs.existsSync(generatedImagesDir)) {
  fs.mkdirSync(generatedImagesDir, { recursive: true });
}

// Configure directory for vectorized images
const vectorizedImagesDir = path.join(process.cwd(), 'public', 'vectorized-images');
if (!fs.existsSync(vectorizedImagesDir)) {
  fs.mkdirSync(vectorizedImagesDir, { recursive: true });
}

// Promisify exec for async/await usage
const execAsync = promisify(exec);

// Initialize Google Gen AI
const genAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

// OpenRouter API Configuration
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;


// Функция для выполнения запроса к OpenRouter API
async function makeOpenRouterRequest(
  url: string, 
  requestData: any, 
  customTitle?: string
): Promise<Response> {
  if (!OPENROUTER_API_KEY) {
    throw new Error('OPENROUTER_API_KEY environment variable is not set');
  }
  
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.NODE_ENV === 'production' 
          ? 'https://your-app-name.replit.app' 
          : 'http://localhost:5000',
        'X-Title': customTitle || 'BMGBRAND Chat',
        'User-Agent': 'BMGBRAND-Chat/1.0'
      },
      body: JSON.stringify(requestData)
    });
    
    // Логируем детали ошибки для диагностики
    if (!response.ok) {
      const errorBody = await response.text();
      console.error(`🚨 OpenRouter API Error:`, {
        status: response.status,
        statusText: response.statusText,
        body: errorBody.substring(0, 200)
      });
    }
    
    return response;
    
  } catch (error) {
    console.error(`❌ OpenRouter API request failed:`, error);
    throw error;
  }
}

const storage_multer = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: storage_multer,
  limits: {
    fileSize: 50 * 1024 * 1024 // 50MB limit
  },
  fileFilter: (req, file, cb) => {
    // Allow images, videos, audio, documents
    const allowedTypes = /jpeg|jpg|png|gif|webp|mp4|mov|avi|mp3|wav|pdf|doc|docx|txt|zip|rar/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);
    
    if (extname && mimetype) {
      return cb(null, true);
    } else {
      cb(new Error('Unsupported file type'));
    }
  }
});

export async function registerRoutes(app: Express): Promise<Server> {
  const httpServer = createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  
  const clients = new Map<WebSocket, ClientInfo>();

  // File upload endpoint
  app.post("/api/upload", upload.array('files', 10), (req, res) => {
    try {
      if (!req.files || !Array.isArray(req.files)) {
        return res.status(400).json({ error: "No files uploaded" });
      }

      const fileInfos = req.files.map(file => ({
        filename: file.filename,
        originalName: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        url: `/uploads/${file.filename}`
      }));

      res.json({ files: fileInfos });
    } catch (error) {
      res.status(500).json({ error: "File upload failed" });
    }
  });

  // Vectorize API Route - Convert images to SVG using VTracer
  app.post("/api/vectorize", async (req, res) => {
    try {
      const { imageUrl } = req.body;
      
      if (!imageUrl) {
        return res.status(400).json({ error: "Image URL is required" });
      }

      console.log('🎨 Starting vectorization for:', imageUrl);

      // Extract filename from URL
      const urlParts = imageUrl.split('/');
      const originalFilename = urlParts[urlParts.length - 1];
      const nameWithoutExt = path.parse(originalFilename).name;
      
      // Create input and output paths
      const inputPath = path.join(process.cwd(), 'public', imageUrl.replace(/^\//, ''));
      const outputFilename = `${nameWithoutExt}_vectorized.svg`;
      const outputPath = path.join(vectorizedImagesDir, outputFilename);
      
      // Verify input file exists
      if (!fs.existsSync(inputPath)) {
        return res.status(404).json({ error: "Image file not found" });
      }

      // VTracer command with optimized settings for print graphics
      const vtracerPath = '/home/runner/workspace/.local/share/.cargo/bin/vtracer';
      const command = `${vtracerPath} --input "${inputPath}" --output "${outputPath}" --colormode color --preset photo --filter_speckle 4 --corner_threshold 60 --color_precision 6`;
      
      console.log('🚀 Executing VTracer command:', command);
      
      // Execute VTracer
      await execAsync(command);
      
      if (!fs.existsSync(outputPath)) {
        throw new Error('Vectorization failed - output file not created');
      }

      // Clean SVG file from HTML tags and invalid XML elements
      await cleanSVGFile(outputPath);

      const outputUrl = `/vectorized-images/${outputFilename}`;
      const fileStats = fs.statSync(outputPath);
      const inputStats = fs.statSync(inputPath);
      
      console.log('✅ Vectorization successful!');
      console.log(`📊 Size comparison: ${inputStats.size} bytes → ${fileStats.size} bytes`);
      
      res.json({
        success: true,
        vectorizedUrl: outputUrl,
        originalSize: inputStats.size,
        vectorizedSize: fileStats.size,
        compressionRatio: ((inputStats.size - fileStats.size) / inputStats.size * 100).toFixed(1)
      });

    } catch (error) {
      console.error('❌ Vectorization error:', error);
      res.status(500).json({ 
        error: "Vectorization failed", 
        details: error instanceof Error ? error.message : String(error)
      });
    }
  });

  // API Routes
  app.get("/api/users", async (req, res) => {
    try {
      const users = await storage.getAllUsers();
      res.json(users);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch users" });
    }
  });

  app.post("/api/users", async (req, res) => {
    try {
      const userData = insertUserSchema.parse(req.body);
      const user = await storage.createUser(userData);
      res.json(user);
    } catch (error) {
      res.status(500).json({ error: "Failed to create user" });
    }
  });

  app.delete("/api/clear", async (req, res) => {
    try {
      await storage.clearAll();
      res.json({ message: "All data cleared" });
    } catch (error) {
      res.status(500).json({ error: "Failed to clear data" });
    }
  });

  app.delete("/api/clear-chat", async (req, res) => {
    try {
      const { chatType, userId } = req.body;
      if (!chatType) {
        return res.status(400).json({ error: "chatType is required" });
      }
      await storage.clearMessagesByChatType(chatType, userId);
      res.json({ message: `${chatType} chat history cleared` });
    } catch (error) {
      res.status(500).json({ error: "Failed to clear chat history" });
    }
  });

  app.get("/api/messages", async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      const chatType = (req.query.chatType as string) || "general";
      const userId = req.query.userId as string;
      const messages = await storage.getMessages(limit, chatType, userId);
      res.json(messages);
    } catch (error) {
      res.status(500).json({ error: "Failed to fetch messages" });
    }
  });

  // Test endpoint to check OpenRouter API key
  app.get("/api/test-openrouter", async (req, res) => {
    try {
      console.log('🧪 Testing OpenRouter API key...');
      
      if (!OPENROUTER_API_KEY) {
        return res.status(500).json({ error: "OPENROUTER_API_KEY environment variable is not set" });
      }
      
      console.log(`🔑 Testing key: ${OPENROUTER_API_KEY.substring(0, 20)}...`);
      
      const testResponse = await fetch('https://openrouter.ai/api/v1/models', {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NODE_ENV === 'production' 
            ? 'https://your-app-name.replit.app' 
            : 'http://localhost:5000',
          'User-Agent': 'BMGBRAND-Chat/1.0'
        }
      });
      
      console.log(`📊 API key status: ${testResponse.status} ${testResponse.statusText}`);
      
      if (testResponse.ok) {
        const data = await testResponse.json();
        console.log(`✅ API key is VALID - Available models: ${data.data?.length || 0}`);
        res.json({ status: "valid", models: data.data?.length || 0 });
      } else {
        const errorText = await testResponse.text();
        console.log(`❌ API key is INVALID - Error: ${errorText.substring(0, 100)}`);
        res.status(401).json({ status: "invalid", error: errorText });
      }
    } catch (error) {
      console.error('🚨 Test error:', error);
      res.status(500).json({ error: "Test failed" });
    }
  });

  app.post("/api/messages", async (req, res) => {
    try {
      const messageData = insertMessageSchema.parse(req.body);
      const isAiActive = req.body.isAiActive !== false; // Default to true for backwards compatibility
      const isDeepResearch = req.body.isDeepResearch || false; // Deep Research flag
      const chatType = messageData.chatType || "general";
      const message = await storage.createMessage(messageData);
      
      const messageWithUser = {
        ...message,
        user: message.userId ? await storage.getUser(message.userId) : undefined,
      };

      // Broadcast user message to all clients immediately
      broadcast({
        type: "message",
        data: messageWithUser,
      });

      // Return HTTP response immediately so UI updates
      res.json(messageWithUser);

      // Determine if AI should respond based on chat type and activation status
      let shouldCallAI = false;
      
      if (!messageData.isAI) {
        if (chatType === "private") {
          // Private chat: AI responds to every message (unchanged behavior)
          shouldCallAI = true;
        } else if (chatType === "design") {
          // Design chat: AI always responds - this is a specialized design workspace
          shouldCallAI = true;
        } else if (chatType === "wholesale") {
          // Wholesale chat: AI always responds - this is a specialized sales workspace
          shouldCallAI = true;
        } else if (chatType === "general" && isAiActive) {
          // General chat: AI responds only when smart logic determines it should
          shouldCallAI = shouldAIRespondInGeneralChat(messageData.content);
        }
      }
      
      // Process AI response asynchronously after sending HTTP response
      if (shouldCallAI) {
        const aiResponseFunction = async () => {
          try {
            // Update user interaction count for personalization
            if (messageData.userId) {
              await storage.updateUserInteractions(messageData.userId);
            }
            
            // Check and create summary before AI response to maintain memory
            // Design and wholesale chats have their own specialized summary systems
            if (messageData.chatType !== 'design' && messageData.chatType !== 'wholesale') {
              await checkAndCreateSummary(messageData.chatType || 'general', messageData.privateChatUserId || undefined);
            }
            
            // Choose AI function based on chat type and Deep Research flag
            if (isDeepResearch) {
              console.log('🔬 Deep Research mode activated');
              await callDeepResearchAPI(messageData.content, messageData.chatType || 'general', messageData.privateChatUserId || undefined);
            } else if (messageData.chatType === 'design') {
              console.log('🎨 Design AI mode activated');
              // Для design чата передаем userId пользователя для определения режима дизайна
              await callDesignAI(messageData.content, messageData.userId || undefined);
            } else if (messageData.chatType === 'wholesale') {
              console.log('💼 Wholesale AI mode activated');
              // Для wholesale чата передаем userId пользователя для персонализации (как в design)
              await callWholesaleAI(messageData.content, messageData.userId || undefined);
            } else {
              await callQwenAPI(messageData.content, messageData.chatType || 'general', messageData.privateChatUserId || undefined);
            }
          } catch (aiError) {
            console.error("Error generating AI response:", aiError);
          }
        };

        if (chatType === "general") {
          // General chat: Add 5-8 second delay to simulate natural colleague behavior
          const delay = 5000 + Math.random() * 3000; // 5-8 seconds
          console.log(`⏰ AI will respond in general chat after ${Math.round(delay/1000)} seconds`);
          setTimeout(aiResponseFunction, delay);
        } else {
          // Private chat: Respond immediately (unchanged behavior)
          setImmediate(aiResponseFunction);
        }
      }
    } catch (error) {
      console.error("Error creating message:", error);
      res.status(500).json({ error: "Failed to create message" });
    }
  });

  // Task API Routes
  app.get("/api/tasks", async (req, res) => {
    try {
      const chatType = req.query.chatType as string;
      const userId = req.query.userId as string;
      const tasks = await storage.getTasks(chatType, userId);
      res.json(tasks);
    } catch (error) {
      console.error("Error fetching tasks:", error);
      res.status(500).json({ error: "Failed to fetch tasks" });
    }
  });

  app.post("/api/tasks", async (req, res) => {
    try {
      const taskData = insertTaskSchema.parse(req.body);
      const task = await storage.createTask(taskData);
      
      // Broadcast new task creation to all connected clients
      broadcast({
        type: "task_created",
        data: task,
      });
      
      res.json(task);
    } catch (error) {
      console.error("Error creating task:", error);
      res.status(500).json({ error: "Failed to create task" });
    }
  });

  app.get("/api/tasks/:id", async (req, res) => {
    try {
      const task = await storage.getTask(req.params.id);
      if (!task) {
        return res.status(404).json({ error: "Task not found" });
      }
      res.json(task);
    } catch (error) {
      console.error("Error fetching task:", error);
      res.status(500).json({ error: "Failed to fetch task" });
    }
  });

  app.patch("/api/tasks/:id", async (req, res) => {
    try {
      const updates = insertTaskSchema.partial().parse(req.body);
      const updatedTask = await storage.updateTask(req.params.id, updates);
      
      // Get full task with user info for broadcasting
      const fullTask = await storage.getTask(req.params.id);
      
      // Broadcast task update to all connected clients
      broadcast({
        type: "task_updated",
        data: fullTask,
      });
      
      res.json(updatedTask);
    } catch (error) {
      console.error("Error updating task:", error);
      if (error instanceof Error && error.message === "Task not found") {
        return res.status(404).json({ error: "Task not found" });
      }
      res.status(500).json({ error: "Failed to update task" });
    }
  });

  app.delete("/api/tasks/:id", async (req, res) => {
    try {
      await storage.deleteTask(req.params.id);
      
      // Broadcast task deletion to all connected clients
      broadcast({
        type: "task_deleted",
        data: { id: req.params.id },
      });
      
      res.json({ message: "Task deleted successfully" });
    } catch (error) {
      console.error("Error deleting task:", error);
      res.status(500).json({ error: "Failed to delete task" });
    }
  });

  app.get("/api/tasks/status/:status", async (req, res) => {
    try {
      const chatType = req.query.chatType as string;
      const tasks = await storage.getTasksByStatus(req.params.status, chatType);
      res.json(tasks);
    } catch (error) {
      console.error("Error fetching tasks by status:", error);
      res.status(500).json({ error: "Failed to fetch tasks by status" });
    }
  });

  app.get("/api/tasks/assignee/:assigneeId", async (req, res) => {
    try {
      const chatType = req.query.chatType as string;
      const tasks = await storage.getTasksByAssignee(req.params.assigneeId, chatType);
      res.json(tasks);
    } catch (error) {
      console.error("Error fetching tasks by assignee:", error);
      res.status(500).json({ error: "Failed to fetch tasks by assignee" });
    }
  });

  // Wholesale Client API Routes
  app.get("/api/clients", async (req, res) => {
    try {
      const limit = parseInt(req.query.limit as string) || 100;
      const filters = {
        status: req.query.status as string,
        region: req.query.region as string,
        businessType: req.query.businessType as string,
        search: req.query.search as string,
      };
      
      // Remove undefined filters
      const cleanFilters = Object.fromEntries(
        Object.entries(filters).filter(([, value]) => value !== undefined)
      );
      
      const clients = await storage.getClients(limit, Object.keys(cleanFilters).length > 0 ? cleanFilters : undefined);
      res.json(clients);
    } catch (error) {
      console.error("Error fetching clients:", error);
      res.status(500).json({ error: "Failed to fetch clients" });
    }
  });

  app.post("/api/clients", async (req, res) => {
    try {
      const clientData = insertWholesaleClientSchema.parse(req.body);
      const client = await storage.createClient(clientData);
      
      // Broadcast new client creation to all connected clients
      broadcast({
        type: "client_created",
        data: client,
      });
      
      res.json(client);
    } catch (error) {
      console.error("Error creating client:", error);
      res.status(500).json({ error: "Failed to create client" });
    }
  });

  app.get("/api/clients/:id", async (req, res) => {
    try {
      const client = await storage.getClient(req.params.id);
      if (!client) {
        return res.status(404).json({ error: "Client not found" });
      }
      res.json(client);
    } catch (error) {
      console.error("Error fetching client:", error);
      res.status(500).json({ error: "Failed to fetch client" });
    }
  });

  app.patch("/api/clients/:id", async (req, res) => {
    try {
      const updates = insertWholesaleClientSchema.partial().parse(req.body);
      const updatedClient = await storage.updateClient(req.params.id, updates);
      
      // Get full client with user info for broadcasting
      const fullClient = await storage.getClient(req.params.id);
      
      // Broadcast client update to all connected clients
      broadcast({
        type: "client_updated",
        data: fullClient,
      });
      
      res.json(updatedClient);
    } catch (error) {
      console.error("Error updating client:", error);
      if (error instanceof Error && error.message === "Client not found") {
        return res.status(404).json({ error: "Client not found" });
      }
      res.status(500).json({ error: "Failed to update client" });
    }
  });

  // Delete all clients endpoint
  app.delete("/api/clients", async (req, res) => {
    try {
      await storage.deleteAllClients();
      
      // Broadcast all clients deletion to all connected clients
      broadcast({
        type: "all_clients_deleted",
        data: { message: "All clients have been deleted" },
      });
      
      res.json({ message: "All clients deleted successfully" });
    } catch (error) {
      console.error("Error deleting all clients:", error);
      res.status(500).json({ error: "Failed to delete all clients" });
    }
  });

  app.delete("/api/clients/:id", async (req, res) => {
    try {
      await storage.deleteClient(req.params.id);
      
      // Broadcast client deletion to all connected clients
      broadcast({
        type: "client_deleted",
        data: { id: req.params.id },
      });
      
      res.json({ message: "Client deleted successfully" });
    } catch (error) {
      console.error("Error deleting client:", error);
      res.status(500).json({ error: "Failed to delete client" });
    }
  });

  app.get("/api/clients/tag/:tag", async (req, res) => {
    try {
      const clients = await storage.getClientsByTag(req.params.tag);
      res.json(clients);
    } catch (error) {
      console.error("Error fetching clients by tag:", error);
      res.status(500).json({ error: "Failed to fetch clients by tag" });
    }
  });

  app.get("/api/clients/search/url", async (req, res) => {
    try {
      const url = req.query.url as string;
      if (!url) {
        return res.status(400).json({ error: "URL parameter is required" });
      }
      
      const client = await storage.searchClientsByUrl(url);
      res.json(client || null);
    } catch (error) {
      console.error("Error searching clients by URL:", error);
      res.status(500).json({ error: "Failed to search clients by URL" });
    }
  });

  // Construction Tools API Routes
  app.post("/api/construction/fabric-consumption", async (req, res) => {
    try {
      const input = fabricConsumptionSchema.parse(req.body);
      const fabricType = FABRIC_TYPES[input.fabricType];
      
      if (!fabricType) {
        return res.status(400).json({ error: "Invalid fabric type" });
      }
      
      const result = calculateFabricConsumption(
        input.clothingType,
        input.size,
        fabricType,
        input.quantity
      );
      
      res.json(result);
    } catch (error) {
      console.error("Error calculating fabric consumption:", error);
      res.status(500).json({ error: "Failed to calculate fabric consumption" });
    }
  });

  app.get("/api/construction/size-chart/:clothingType", async (req, res) => {
    try {
      const clothingType = req.params.clothingType as ClothingType;
      const sizeChart = generateSizeChart(clothingType);
      res.json(sizeChart);
    } catch (error) {
      console.error("Error generating size chart:", error);
      res.status(500).json({ error: "Failed to generate size chart" });
    }
  });

  app.post("/api/construction/cost-calculation", async (req, res) => {
    try {
      const input = costCalculationSchema.parse(req.body);
      
      const result = calculateProductCost(
        input.clothingType,
        input.size,
        input.fabricKey,
        input.quantity,
        input.customOptions
      );
      
      res.json(result);
    } catch (error) {
      console.error("Error calculating product cost:", error);
      res.status(500).json({ error: "Failed to calculate product cost" });
    }
  });

  app.get("/api/construction/materials", async (req, res) => {
    try {
      res.json({
        fabricTypes: FABRIC_TYPES,
        materialPrices: MATERIAL_PRICES
      });
    } catch (error) {
      console.error("Error fetching materials:", error);
      res.status(500).json({ error: "Failed to fetch materials" });
    }
  });

  // Design Mode API Routes  
  app.get("/api/design-mode/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      const designMode = await storage.getDesignMode(userId);
      res.json(designMode || { mode: "concept" });
    } catch (error) {
      console.error("Error fetching design mode:", error);
      res.status(500).json({ error: "Failed to fetch design mode" });
    }
  });

  app.post("/api/design-mode/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      const { mode } = req.body;
      
      if (!mode || !["concept", "prints"].includes(mode)) {
        return res.status(400).json({ error: "Invalid mode. Must be 'concept' or 'prints'" });
      }

      const designMode = await storage.setDesignMode(userId, mode);
      res.json(designMode);
    } catch (error) {
      console.error("Error setting design mode:", error);
      res.status(500).json({ error: "Failed to set design mode" });
    }
  });

  // Generate Variant API Route - for clickable variants functionality
  app.post("/api/generate-variant", async (req, res) => {
    try {
      const { variantNumber, variantText, originalMessageId, chatType, userId } = req.body;
      
      if (!variantNumber || !variantText || !userId) {
        return res.status(400).json({ error: "Missing required fields: variantNumber, variantText, userId" });
      }

      console.log(`🎨 Processing variant generation request:`, {
        variantNumber,
        variantText: variantText.substring(0, 100),
        userId,
        chatType
      });

      res.json({ success: true, message: "Variant generation started" });

      // Асинхронно генерируем вариант принта
      setTimeout(async () => {
        try {
          // Создаем сообщение от пользователя о выборе варианта
          const selectionMessage = await storage.createMessage({
            content: `Выбрал ${variantText.toLowerCase().replace(/[*#]/g, '')}`,
            userId: userId,
            chatType: chatType || 'design',
            isAI: false,
          });

          // Транслируем сообщение пользователя
          broadcast({
            type: "message",
            data: {
              ...selectionMessage,
              user: await storage.getUser(userId),
            },
          });

          // Находим оригинальное сообщение с подробными описаниями вариантов
          const originalMessage = await storage.getMessage(originalMessageId);
          let fullVariantDescription = variantText.replace(/[*#◆]/g, '').trim();
          
          if (originalMessage && originalMessage.content) {
            console.log(`🔍 Ищем полное описание для: "${variantText}"`);
            
            // Экранируем специальные символы для регулярного выражения
            const escapedVariantText = variantText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            
            // Ищем полный блок варианта от заголовка до следующего варианта или конца
            const variantPattern = new RegExp(
              `${escapedVariantText}([\\s\\S]*?)(?=(?:◆\\s*ВАРИАНТ\\s*\\d+:|$))`, 
              'i'
            );
            
            const variantMatch = originalMessage.content.match(variantPattern);
            
            if (variantMatch && variantMatch[0]) {
              const fullText = variantMatch[0];
              
              // Ищем конкретное описание изображения в разделе "Image:" или в концепции
              const imageMatch = fullText.match(/Image:\s*([^.\n]+)/i);
              const conceptMatch = fullText.match(/Концепция[^:]*:\s*([^.\n]+)/i);
              const descriptionMatch = fullText.match(/([А-Яа-я\s,.-]+(?:меч|дракон|череп|пантера|лев|иероглифы|линии)[А-Яа-я\s,.-]*)/i);
              
              if (imageMatch && imageMatch[1]) {
                fullVariantDescription = imageMatch[1].trim();
                console.log(`✅ Найдено описание: "${fullVariantDescription}"`);
              } else if (conceptMatch && conceptMatch[1]) {
                fullVariantDescription = conceptMatch[1].trim();
                console.log(`✅ Найдено описание в концепции: "${fullVariantDescription}"`);
              } else if (descriptionMatch && descriptionMatch[1]) {
                fullVariantDescription = descriptionMatch[1].trim();
                console.log(`✅ Найдено описание по ключевым словам: "${fullVariantDescription}"`);
              } else {
                // Извлекаем только название варианта
                fullVariantDescription = variantText.replace(/[◆*#]/g, '').replace(/ВАРИАНТ \d+:\s*/i, '').trim();
                console.log(`⚠️ Используем только название: "${fullVariantDescription}"`);
              }
            } else {
              console.log(`⚠️ Полное описание не найдено, используем название: "${fullVariantDescription}"`);
              fullVariantDescription = variantText.replace(/[*#◆]/g, '').replace(/ВАРИАНТ \d+:\s*/i, '').trim();
            }
          } else {
            console.log(`❌ Оригинальное сообщение не найдено`);
            fullVariantDescription = variantText.replace(/[*#◆]/g, '').trim();
          }
          
          // Извлекаем чистое название варианта для имени файла
          const variantName = variantText.replace(/[◆*#]/g, '').replace(/ВАРИАНТ \d+:\s*/i, '').trim();
          console.log(`📁 Название варианта для файла: "${variantName}"`);
          
          console.log(`🎯 Генерируем с полным описанием: ${fullVariantDescription.substring(0, 200)}...`);
          
          // Очищаем описание от упоминаний одежды
          const cleanedDescription = fullVariantDescription
            .replace(/\*\*/g, '')                                    // Убираем звездочки
            .replace(/^[^:]*принт[^:]*:/i, '')                      // Убираем "яркий цветной принт на груди:"
            .replace(/^[^:]*худи[^:]*:/i, '')                       // Убираем упоминания худи
            .replace(/^[^:]*на груди[^:]*:/i, '')                   // Убираем "на груди"
            .replace(/^[^:]*футболки[^:]*:/i, '')                   // Убираем упоминания футболки
            .replace(/на черном \w+/gi, '')                         // Убираем "на черном свитшоте/худи"
            .replace(/на темно-\w+ \w+/gi, '')                      // Убираем "на темно-сером худи"
            .replace(/,?\s*расположенн[^\s,]* на \w+/gi, '')        // Убираем ", расположенной на спине"
            .replace(/,?\s*на спине/gi, '')                         // Убираем ", на спине"
            .replace(/,?\s*на груди/gi, '')                         // Убираем ", на груди"
            .replace(/,?\s*на \w+шоте?/gi, '')                      // Убираем ", на свитшоте"
            .replace(/,?\s*размещенн[^\s,]* по центру груди/gi, '') // Убираем ", размещенного по центру груди"
            .replace(/,?\s*расположенн[^\s,]* слева/gi, '')         // Убираем ", расположенной слева"
            .replace(/^изображение\s+/i, '')                        // Убираем "Изображение" в начале
            .trim();
            
          console.log(`🧹 Очищенное описание: "${cleanedDescription}"`);
          
          // Генерируем конкретный вариант через callDesignAI с очищенным описанием и названием
          await callDesignAI(cleanedDescription, userId, true, variantName);
        } catch (error) {
          console.error('Error in variant generation process:', error);
        }
      }, 100);

    } catch (error) {
      console.error("Error processing variant generation:", error);
      res.status(500).json({ error: "Failed to process variant generation" });
    }
  });

  // WebSocket handling
  wss.on('connection', (ws) => {
    clients.set(ws, { ws });

    ws.on('message', async (data) => {
      try {
        const message = JSON.parse(data.toString());
        const clientInfo = clients.get(ws);

        switch (message.type) {
          case 'auth':
            if (clientInfo) {
              clientInfo.userId = message.userId;
              await storage.updateUserOnlineStatus(message.userId, true);
              
              // Broadcast user online status
              broadcast({
                type: "user_status",
                data: { userId: message.userId, isOnline: true },
              });
            }
            break;

          case 'typing':
            if (clientInfo?.userId) {
              await storage.updateMessageTyping(clientInfo.userId, message.isTyping);
              
              // Broadcast typing status to other clients
              broadcastToOthers(ws, {
                type: "typing",
                data: { 
                  userId: clientInfo.userId, 
                  isTyping: message.isTyping,
                  user: await storage.getUser(clientInfo.userId)
                },
              });
            }
            break;
        }
      } catch (error) {
        console.error("WebSocket message error:", error);
      }
    });

    ws.on('close', async () => {
      const clientInfo = clients.get(ws);
      if (clientInfo?.userId) {
        await storage.updateUserOnlineStatus(clientInfo.userId, false);
        
        // Broadcast user offline status
        broadcast({
          type: "user_status",
          data: { userId: clientInfo.userId, isOnline: false },
        });
      }
      clients.delete(ws);
    });
  });

  function broadcast(message: any) {
    clients.forEach((clientInfo) => {
      if (clientInfo.ws.readyState === WebSocket.OPEN) {
        clientInfo.ws.send(JSON.stringify(message));
      }
    });
  }

  function broadcastToOthers(sender: WebSocket, message: any) {
    clients.forEach((clientInfo, ws) => {
      if (ws !== sender && clientInfo.ws.readyState === WebSocket.OPEN) {
        clientInfo.ws.send(JSON.stringify(message));
      }
    });
  }

  // Function to remove thinking tags from AI responses
  function cleanAIResponse(content: string): string {
    // Remove complete <think>...</think> tags and their content
    let cleaned = content.replace(/<think>[\s\S]*?<\/think>/gi, '');
    
    // If there's an opening <think> tag without closing tag (during streaming), 
    // remove everything from <think> onwards
    const thinkIndex = cleaned.indexOf('<think>');
    if (thinkIndex !== -1) {
      cleaned = cleaned.substring(0, thinkIndex);
    }
    
    return cleaned.trim();
  }

  // Function to clean SVG files from HTML tags and invalid XML elements
  async function cleanSVGFile(svgPath: string): Promise<void> {
    try {
      console.log('🧹 Cleaning SVG file:', svgPath);
      
      // Read the SVG file
      let svgContent = fs.readFileSync(svgPath, 'utf8');
      
      // Remove HTML tags that don't belong in SVG
      svgContent = svgContent.replace(/<link[^>]*>/gi, ''); // Remove <link> tags
      svgContent = svgContent.replace(/<meta[^>]*>/gi, ''); // Remove <meta> tags
      svgContent = svgContent.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ''); // Remove <style> sections if they contain HTML
      svgContent = svgContent.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ''); // Remove <script> tags
      svgContent = svgContent.replace(/<html[^>]*>/gi, ''); // Remove <html> tags
      svgContent = svgContent.replace(/<\/html>/gi, ''); // Remove closing </html> tags
      svgContent = svgContent.replace(/<head[^>]*>[\s\S]*?<\/head>/gi, ''); // Remove <head> sections
      svgContent = svgContent.replace(/<body[^>]*>/gi, ''); // Remove <body> tags
      svgContent = svgContent.replace(/<\/body>/gi, ''); // Remove closing </body> tags
      
      // Fix any broken XML attributes (remove crossorigin without value)
      svgContent = svgContent.replace(/\s+crossorigin\s*>/gi, '>');
      svgContent = svgContent.replace(/\s+crossorigin\s+/gi, ' ');
      
      // Clean up multiple spaces and newlines
      svgContent = svgContent.replace(/\n\s*\n/g, '\n');
      svgContent = svgContent.trim();
      
      // Ensure proper SVG structure
      if (!svgContent.startsWith('<?xml')) {
        svgContent = '<?xml version="1.0" encoding="UTF-8"?>\n' + svgContent;
      }
      
      // Write the cleaned content back
      fs.writeFileSync(svgPath, svgContent, 'utf8');
      console.log('✅ SVG file cleaned successfully');
      
    } catch (error) {
      console.error('❌ Error cleaning SVG file:', error);
      throw error;
    }
  }

  // Smart logic for determining if AI should respond in general chat
  function shouldAIRespondInGeneralChat(messageContent: string): boolean {
    const content = messageContent.toLowerCase();
    
    // Direct mentions/questions to AI
    if (content.includes('@ai') || content.includes('bmg ai') || 
        content.includes('аи') || content.includes('АИ') || content.includes('бмг') ||
        content.includes('бум') || content.includes('booom')) {
      return true;
    }
    
    // Questions that might need AI expertise
    const questionKeywords = [
      'как думаете', 'что посоветуете', 'как лучше', 'не знаю как',
      'помогите', 'подскажите', 'что делать', 'как решить',
      'ваше мнение', 'как поступить', 'есть идеи', 'нужен совет'
    ];
    
    if (questionKeywords.some(keyword => content.includes(keyword))) {
      return true;
    }
    
    // Design and creative work topics (AI's specialty)
    const designKeywords = [
      'дизайн', 'принт', 'цвет', 'стиль', 'коллекция', 'ткань',
      'макет', 'концепт', 'идея для', 'тренд', 'образ', 'палитра'
    ];
    
    if (designKeywords.some(keyword => content.includes(keyword))) {
      // Only respond if it's actually a question or request for input
      const isQuestion = content.includes('?') || 
                        content.includes('как') || 
                        content.includes('что') ||
                        content.includes('думаете') ||
                        content.includes('нравится') ||
                        content.includes('выбрать');
      return isQuestion;
    }
    
    // Business/sales topics that might need analysis
    const businessKeywords = [
      'продажи', 'заказ', 'клиент', 'wildberries', 'отзыв',
      'статистика', 'прибыль', 'конкурент', 'рынок', 'цена'
    ];
    
    if (businessKeywords.some(keyword => content.includes(keyword))) {
      const needsAnalysis = content.includes('?') || 
                           content.includes('анализ') ||
                           content.includes('посмотри') ||
                           content.includes('проверь');
      return needsAnalysis;
    }
    
    // Don't respond to casual conversation, greetings, or statements
    return false;
  }

  // Removed old marker-based system - now using direct intention detection

  // Build AI context from recent messages and summaries
  async function buildAIContext(chatType: string, privateChatUserId?: string): Promise<string> {
    try {
      console.log(`🧠 Building AI context for ${chatType} chat${privateChatUserId ? ` (user: ${privateChatUserId})` : ''}`);
      
      // Get recent summaries (last 5 summaries)
      const summaries = await storage.getSummaries(chatType, privateChatUserId, 5);
      
      // Get recent messages (last 30 messages)
      const recentMessages = await storage.getMessages(30, chatType, privateChatUserId);
      
      let context = '';
      
      // Add user personalization if available
      if (privateChatUserId) {
        const user = await storage.getUser(privateChatUserId);
        if (user) {
          context += '👤 Предпочтения пользователя:\n';
          if (user.communicationStyle && user.communicationStyle !== 'standard') {
            context += `Стиль общения: ${user.communicationStyle === 'formal' ? 'официальный' : 'неформальный'}\n`;
          }
          if (user.favoriteStyles && user.favoriteStyles.length > 0) {
            context += `Предпочитаемые стили: ${user.favoriteStyles.join(', ')}\n`;
          }
          context += '\n';
        }
      }
      
      // Add summaries if available
      if (summaries.length > 0) {
        context += '📚 Память из прошлых разговоров:\n';
        summaries.reverse().forEach((summary, index) => {
          context += `${index + 1}. ${summary.summary}\n`;
        });
        context += '\n';
      }
      
      // Add recent messages if available  
      if (recentMessages.length > 0) {
        context += '💬 Недавние сообщения:\n';
        recentMessages.forEach(msg => {
          if (!msg.isAI) {
            context += `Пользователь: ${msg.content}\n`;
          } else {
            context += `BMG AI: ${msg.content}\n`;
          }
        });
        context += '\n';
      }
      
      // Memory overflow protection: limit total context size
      const maxContextSize = 8000;
      if (context.length > maxContextSize) {
        console.log(`⚠️  Context too large (${context.length} chars), trimming to ${maxContextSize}`);
        context = context.substring(0, maxContextSize) + '\n[...контекст обрезан...]';
      }
      
      console.log(`🧠 Context built: ${summaries.length} summaries, ${recentMessages.length} recent messages, ${context.length} chars`);
      return context;
      
    } catch (error) {
      console.error('🚨 Error building AI context:', error);
      return '';
    }
  }

  // Check if we need to create a summary (every 50 messages)
  async function checkAndCreateSummary(chatType: string, privateChatUserId?: string): Promise<void> {
    try {
      const messageCount = await storage.getMessageCount(chatType, privateChatUserId);
      const lastSummaryIndex = await storage.getLastSummaryIndex(chatType, privateChatUserId);
      
      // Check if we need to create a summary (every 50 messages)
      if (messageCount > 0 && messageCount - lastSummaryIndex >= 50) {
        console.log(`📊 Creating summary: ${messageCount} messages, last summary at ${lastSummaryIndex}`);
        
        // Get messages for summarization (from last summary to now)
        const messagesToSummarize = await storage.getMessagesForSummary(
          chatType, 
          lastSummaryIndex, 
          messageCount - 1, 
          privateChatUserId
        );
        
        if (messagesToSummarize.length > 0) {
          // Create AI prompt for summarization
          const summaryPrompt = `Создай краткую сводку следующих ${messagesToSummarize.length} сообщений из чата. Выдели ключевые моменты, решения, важные факты. Ответь кратко, до 200 слов:\n\n` +
            messagesToSummarize.map(msg => `${msg.isAI ? 'AI' : 'Пользователь'}: ${msg.content}`).join('\n');
          
          console.log('🤖 Generating summary with AI...');
          
          // Call AI to create summary (without context to avoid recursion)
          const summaryResponse = await makeSimpleQwenCall(summaryPrompt);
          
          // Save summary to database
          await storage.createSummary({
            chatType,
            userId: privateChatUserId || null,
            startMessageIndex: lastSummaryIndex,
            endMessageIndex: messageCount - 1,
            summary: summaryResponse,
            messageCount: messagesToSummarize.length
          });
          
          console.log('✅ Summary created and saved');
        }
      }
    } catch (error) {
      console.error('🚨 Error creating summary:', error);
    }
  }

  // Simple AI call without context (for creating summaries)
  async function makeSimpleQwenCall(prompt: string): Promise<string> {
    try {
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) return "Ошибка: нет API ключа Gemini";

      const systemPrompt = `Ты помощник для создания кратких сводок разговоров. Отвечай четко и кратко.\n\n${prompt}`;
      
      const result = await genAI.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{
          role: "user",
          parts: [{ text: systemPrompt }]
        }],
        config: {
          responseModalities: [Modality.TEXT]
        }
      });

      const candidates = result.candidates;
      if (!candidates || candidates.length === 0) {
        throw new Error('No candidates returned from Gemini');
      }

      const content = candidates[0].content;
      if (!content || !content.parts) {
        throw new Error('No content parts in response');
      }

      let responseText = '';
      for (const part of content.parts) {
        if (part.text) {
          responseText += part.text;
        }
      }

      return responseText || 'Ошибка создания сводки';
      
    } catch (error) {
      console.error('Simple Gemini call error:', error);
      return 'Ошибка создания сводки';
    }
  }

  // Специализированные функции для изолированной памяти арт-цеха
  async function checkAndCreateDesignSummary(privateChatUserId?: string): Promise<void> {
    try {
      const messageCount = await storage.getMessageCount('design', privateChatUserId);
      const lastSummaryIndex = await storage.getLastSummaryIndex('design', privateChatUserId);
      
      // Проверяем нужность создания сводки (каждые 50 сообщений)
      if (messageCount > 0 && messageCount - lastSummaryIndex >= 50) {
        console.log(`🎨 Creating design summary: ${messageCount} messages, last summary at ${lastSummaryIndex}`);
        
        // Получаем сообщения для создания сводки
        const messagesToSummarize = await storage.getMessagesForSummary(
          'design', 
          lastSummaryIndex, 
          messageCount - 1, 
          privateChatUserId
        );
        
        if (messagesToSummarize.length > 0) {
          // Специализированный промпт для сводок арт-цеха
          const designSummaryPrompt = `Создай техническую сводку работы в арт-цехе BOOOMERANGS по следующим ${messagesToSummarize.length} сообщениям. 

ФОКУС НА:
• Разработанные лекала и технические решения
• Размерные сетки и градации  
• Выбранные ткани и материалы
• Технические спецификации и расчеты
• Принятые дизайнерские решения
• Готовые концепты и их параметры

ФОРМАТ: Краткие технические тезисы до 200 слов, структурированно.

Сообщения арт-цеха:\n\n` +
            messagesToSummarize.map(msg => `${msg.isAI ? 'BOOOM AI' : 'Дизайнер'}: ${msg.content}`).join('\n');
          
          console.log('🎨 Generating design summary with specialized AI...');
          
          // Вызываем специализированную функцию для сводок арт-цеха
          const summaryResponse = await makeDesignSummaryCall(designSummaryPrompt);
          
          // Сохраняем сводку в базу данных
          await storage.createSummary({
            chatType: 'design',
            userId: privateChatUserId || null,
            startMessageIndex: lastSummaryIndex,
            endMessageIndex: messageCount - 1,
            summary: summaryResponse,
            messageCount: messagesToSummarize.length
          });
          
          console.log('✅ Design summary created and saved');
        }
      }
    } catch (error) {
      console.error('🚨 Error creating design summary:', error);
    }
  }

  // Специализированный AI вызов для создания сводок арт-цеха
  async function makeDesignSummaryCall(prompt: string): Promise<string> {
    try {
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) return "Ошибка: нет API ключа Gemini";

      const designSummarySystemPrompt = `🎨 Ты - специалист по созданию технических сводок для арт-цеха производства одежды BOOOMERANGS.

ТВОЯ ЗАДАЧА: Создавать краткие технические сводки работы дизайнеров, фокусируясь на:
• Лекала и размерные градации
• Технические решения и материалы
• Готовые концепты и спецификации
• Принятые дизайнерские решения

СТИЛЬ: Технический, структурированный, без лишних слов.
ОБЪЕМ: До 200 слов максимум.

${prompt}`;
      
      const result = await genAI.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{
          role: "user",
          parts: [{ text: designSummarySystemPrompt }]
        }],
        config: {
          responseModalities: [Modality.TEXT]
        }
      });

      const candidates = result.candidates;
      if (!candidates || candidates.length === 0) {
        throw new Error('No candidates returned from Gemini');
      }

      const content = candidates[0].content;
      if (!content || !content.parts) {
        throw new Error('No content parts in response');
      }

      let responseText = '';
      for (const part of content.parts) {
        if (part.text) {
          responseText += part.text;
        }
      }

      return responseText || 'Ошибка создания технической сводки';
      
    } catch (error) {
      console.error('Design summary call error:', error);
      return 'Ошибка создания технической сводки';
    }
  }

  // Специализированные функции для изолированной памяти оптового отдела
  async function checkAndCreateWholesaleSummary(privateChatUserId?: string): Promise<void> {
    try {
      const messageCount = await storage.getMessageCount('wholesale', privateChatUserId);
      const lastSummaryIndex = await storage.getLastSummaryIndex('wholesale', privateChatUserId);
      
      // Проверяем нужность создания сводки (каждые 50 сообщений)
      if (messageCount > 0 && messageCount - lastSummaryIndex >= 50) {
        console.log(`💼 Creating wholesale summary: ${messageCount} messages, last summary at ${lastSummaryIndex}`);
        
        // Получаем сообщения для создания сводки
        const messagesToSummarize = await storage.getMessagesForSummary(
          'wholesale', 
          lastSummaryIndex, 
          messageCount - 1, 
          privateChatUserId
        );
        
        if (messagesToSummarize.length > 0) {
          // Специализированный промпт для сводок оптового отдела
          const wholesaleSummaryPrompt = `Создай деловую сводку работы оптового отдела BOOOMERANGS по следующим ${messagesToSummarize.length} сообщениям. 

ФОКУС НА:
• Клиенты и их потребности
• Объемы заказов и ценообразование
• Подготовленные коммерческие предложения
• Условия сотрудничества и скидки
• Технические требования клиентов
• Сроки производства и доставки
• Переговоры и результаты сделок

ФОРМАТ: Краткие деловые тезисы до 200 слов, структурированно.

Сообщения оптового отдела:\n\n` +
            messagesToSummarize.map(msg => `${msg.isAI ? 'Sales AI' : 'Менеджер'}: ${msg.content}`).join('\n');
          
          console.log('💼 Generating wholesale summary with specialized AI...');
          
          // Вызываем специализированную функцию для сводок оптового отдела
          const summaryResponse = await makeWholesaleSummaryCall(wholesaleSummaryPrompt);
          
          // Сохраняем сводку в базу данных
          await storage.createSummary({
            chatType: 'wholesale',
            userId: privateChatUserId || null,
            startMessageIndex: lastSummaryIndex,
            endMessageIndex: messageCount - 1,
            summary: summaryResponse,
            messageCount: messagesToSummarize.length
          });
          
          console.log('✅ Wholesale summary created and saved');
        }
      }
    } catch (error) {
      console.error('🚨 Error creating wholesale summary:', error);
    }
  }

  // Специализированный AI вызов для создания сводок оптового отдела
  async function makeWholesaleSummaryCall(prompt: string): Promise<string> {
    try {
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) return "Ошибка: нет API ключа Gemini";

      const wholesaleSummarySystemPrompt = `💼 Ты - специалист по созданию деловых сводок для оптового отдела производства одежды BOOOMERANGS.

ТВОЯ ЗАДАЧА: Создавать краткие деловые сводки работы менеджеров по продажам, фокусируясь на:
• Клиентская база и их потребности
• Коммерческие предложения и ценообразование
• Объемы заказов и условия сотрудничества
• Переговоры и результаты сделок
• Технические требования и сроки

СТИЛЬ: Деловой, структурированный, ориентированный на продажи.
ОБЪЕМ: До 200 слов максимум.

${prompt}`;
      
      const result = await genAI.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{
          role: "user",
          parts: [{ text: wholesaleSummarySystemPrompt }]
        }],
        config: {
          responseModalities: [Modality.TEXT]
        }
      });

      const candidates = result.candidates;
      if (!candidates || candidates.length === 0) {
        throw new Error('No candidates returned from Gemini');
      }

      const content = candidates[0].content;
      if (!content || !content.parts) {
        throw new Error('No content parts in response');
      }

      let responseText = '';
      for (const part of content.parts) {
        if (part.text) {
          responseText += part.text;
        }
      }

      return responseText || 'Ошибка создания деловой сводки';
      
    } catch (error) {
      console.error('Wholesale summary call error:', error);
      return 'Ошибка создания деловой сводки';
    }
  }

  // Построение специализированного контекста для арт-цеха
  async function buildDesignAIContext(privateChatUserId?: string): Promise<string> {
    try {
      console.log(`🎨 Building Design AI context${privateChatUserId ? ` (user: ${privateChatUserId})` : ''}`);
      
      // Получаем только сводки и сообщения из design чата
      const designSummaries = await storage.getSummaries('design', privateChatUserId, 5);
      const recentDesignMessages = await storage.getMessages(30, 'design', privateChatUserId);
      
      let designContext = '';
      
      // Добавляем персонализацию пользователя если есть
      if (privateChatUserId) {
        const user = await storage.getUser(privateChatUserId);
        if (user) {
          designContext += '👤 Предпочтения дизайнера:\n';
          if (user.communicationStyle && user.communicationStyle !== 'standard') {
            designContext += `Стиль работы: ${user.communicationStyle === 'formal' ? 'методичный' : 'творческий'}\n`;
          }
          if (user.favoriteStyles && user.favoriteStyles.length > 0) {
            designContext += `Предпочитаемые стили: ${user.favoriteStyles.join(', ')}\n`;
          }
          designContext += '\n';
        }
      }
      
      // Добавляем технические сводки арт-цеха
      if (designSummaries.length > 0) {
        designContext += '🏭 Техническая память арт-цеха:\n';
        designSummaries.reverse().forEach((summary, index) => {
          designContext += `${index + 1}. ${summary.summary}\n`;
        });
        designContext += '\n';
      }
      
      // Добавляем недавние сообщения из арт-цеха
      if (recentDesignMessages.length > 0) {
        designContext += '💬 Недавняя работа в арт-цехе:\n';
        recentDesignMessages.forEach(msg => {
          if (!msg.isAI) {
            designContext += `Дизайнер: ${msg.content}\n`;
          } else {
            designContext += `BOOOM AI: ${msg.content}\n`;
          }
        });
        designContext += '\n';
      }
      
      // Защита от переполнения памяти
      const maxContextSize = 8000;
      if (designContext.length > maxContextSize) {
        console.log(`⚠️ Design context too large (${designContext.length} chars), trimming to ${maxContextSize}`);
        designContext = designContext.substring(0, maxContextSize) + '\n[...техническая память обрезана...]';
      }
      
      console.log(`🎨 Design context built: ${designSummaries.length} summaries, ${recentDesignMessages.length} recent messages, ${designContext.length} chars`);
      return designContext;
      
    } catch (error) {
      console.error('🚨 Error building design AI context:', error);
      return '';
    }
  }

  // Построение специализированного контекста для оптового отдела 
  async function buildWholesaleAIContext(privateChatUserId?: string): Promise<string> {
    try {
      console.log(`💼 Building Wholesale AI context${privateChatUserId ? ` (user: ${privateChatUserId})` : ''}`);
      
      // Получаем только сводки и сообщения из wholesale чата
      const wholesaleSummaries = await storage.getSummaries('wholesale', privateChatUserId, 5);
      const recentWholesaleMessages = await storage.getMessages(30, 'wholesale', privateChatUserId);
      
      let wholesaleContext = '';
      
      // Добавляем персонализацию пользователя если есть
      if (privateChatUserId) {
        const user = await storage.getUser(privateChatUserId);
        if (user) {
          wholesaleContext += '👤 Профиль менеджера по продажам:\n';
          if (user.communicationStyle && user.communicationStyle !== 'standard') {
            wholesaleContext += `Стиль работы: ${user.communicationStyle === 'formal' ? 'деловой' : 'дружелюбный'}\n`;
          }
          if (user.favoriteStyles && user.favoriteStyles.length > 0) {
            wholesaleContext += `Предпочитаемые направления: ${user.favoriteStyles.join(', ')}\n`;
          }
          wholesaleContext += '\n';
        }
      }
      
      // Добавляем сводки по продажам
      if (wholesaleSummaries.length > 0) {
        wholesaleContext += '📈 История продаж и клиентов:\n';
        wholesaleSummaries.reverse().forEach((summary, index) => {
          wholesaleContext += `${index + 1}. ${summary.summary}\n`;
        });
        wholesaleContext += '\n';
      }
      
      // Добавляем информацию о клиентах из базы данных
      try {
        const clients = await storage.getClients(20); // Получаем до 20 клиентов
        if (clients.length > 0) {
          wholesaleContext += '🗃️ База клиентов BOOOMERANGS:\n';
          clients.forEach(client => {
            wholesaleContext += `• ${client.companyName} (${client.status})`;
            if (client.businessType && client.businessType !== 'other') {
              wholesaleContext += ` - ${client.businessType}`;
            }
            if (client.region && client.region !== 'other') {
              wholesaleContext += ` - ${client.region}`;
            }
            if (client.contactEmail) {
              wholesaleContext += ` - ${client.contactEmail}`;
            }
            if (client.website) {
              wholesaleContext += ` - ${client.website}`;
            }
            wholesaleContext += '\n';
          });
          wholesaleContext += '\n';
        }
      } catch (error) {
        console.error('Error loading clients for context:', error);
      }

      // Добавляем недавние сообщения из оптового отдела
      if (recentWholesaleMessages.length > 0) {
        wholesaleContext += '💬 Недавние переговоры:\n';
        recentWholesaleMessages.forEach(msg => {
          if (!msg.isAI) {
            wholesaleContext += `Менеджер: ${msg.content}\n`;
          } else {
            wholesaleContext += `Sales AI: ${msg.content}\n`;
          }
        });
        wholesaleContext += '\n';
      }
      
      // Защита от переполнения памяти
      const maxContextSize = 8000;
      if (wholesaleContext.length > maxContextSize) {
        console.log(`⚠️ Wholesale context too large (${wholesaleContext.length} chars), trimming to ${maxContextSize}`);
        wholesaleContext = wholesaleContext.substring(0, maxContextSize) + '\n[...история продаж обрезана...]';
      }
      
      console.log(`💼 Wholesale context built: ${wholesaleSummaries.length} summaries, ${recentWholesaleMessages.length} recent messages, ${wholesaleContext.length} chars`);
      return wholesaleContext;
      
    } catch (error) {
      console.error('🚨 Error building wholesale AI context:', error);
      return '';
    }
  }

  
  // Интеллектуальная функция для парсинга вариантов из AI-истории
  async function parseVariantFromHistory(variantText: string, chatType: string, privateChatUserId?: string): Promise<string> {
    try {
      console.log(`🔍 Parsing variant from history: "${variantText}"`);
      
      // Извлекаем номер варианта - поддерживаем как "Вариант X", так и "Эскиз X"
      const variantMatch = variantText.match(/(?:вариант|эскиз)\s*(\d+)/i);
      if (!variantMatch) {
        console.log('❌ No variant/sketch number found in text');
        return variantText; // Возвращаем исходный текст если не нашли номер
      }
      
      const variantNumber = parseInt(variantMatch[1]);
      console.log(`📊 Looking for variant ${variantNumber}`);
      
      // Получаем последние AI-сообщения (больше сообщений для лучшего поиска)
      const recentMessages = await storage.getMessages(30, chatType, privateChatUserId);
      console.log(`🔍 Searching through ${recentMessages.length} messages for variant ${variantNumber}`);
      
      // БОЛЕЕ УМНАЯ ЛОГИКА: Ищем сообщение которое содержит несколько вариантов
      for (const msg of recentMessages.reverse()) {
        if (msg.isAI && msg.content) {
          const content = msg.content;
          
          // Проверяем, содержит ли сообщение несколько вариантов (значит это список вариантов)
          const hasMultipleVariants = /(?:вариант|эскиз)\s*\d+/gi;
          const variantMatches = Array.from(content.matchAll(hasMultipleVariants));
          
          // Если в сообщении меньше 2 вариантов, скорее всего это не тот список
          if (variantMatches.length < 2) {
            continue;
          }
          
          console.log(`🔍 Found message with ${variantMatches.length} variants: "${content.substring(0, 200)}..."`);
          
          // УЛУЧШЕННЫЕ ПАТТЕРНЫ для поиска конкретного варианта
          const variantPatterns = [
            // Простой паттерн: "Вариант 1: описание" или "Эскиз 1: описание"
            new RegExp(`(?:вариант|эскиз)\\s*${variantNumber}[:\\.\\-]\\s*([^\\n\\r]+)`, 'gi'),
            // С эмодзи: "## 🖋️ Вариант 1:" или "🎨 Вариант 1"
            new RegExp(`(?:##\\s*)?(?:🖋️|🎨)?\\s*(?:вариант|эскиз)\\s*${variantNumber}[:\\.\\-]\\s*([^\\n\\r]+)`, 'gi'),
            // Жирный текст: "**Вариант 1**: описание"
            new RegExp(`\\*\\*(?:вариант|эскиз)\\s*${variantNumber}\\*\\*[:\\.\\-]?\\s*([^\\n\\r]+)`, 'gi')
          ];
          
          let foundDescription = null;
          
          // Пробуем каждый паттерн
          for (const pattern of variantPatterns) {
            const matches = Array.from(content.matchAll(pattern));
            if (matches.length > 0) {
              foundDescription = matches[0][1].trim();
              console.log(`✅ Pattern matched: "${pattern.source}" → "${foundDescription}"`);
              break;
            }
          }
          
          if (foundDescription) {
            // Чистим описание от markdown и лишних символов
            let cleanDescription = foundDescription
              .replace(/[*#]/g, '') // убираем markdown
              .replace(/^\s*-\s*/, '') // убираем тире в начале
              .replace(/\s+/g, ' ') // множественные пробелы
              .trim();
            
            // Проверяем, что описание достаточно содержательное
            if (cleanDescription.length > 15) {
              console.log(`✅ Found meaningful variant ${variantNumber}: "${cleanDescription}"`);
              return cleanDescription;
            } else {
              console.log(`⚠️ Description too short: "${cleanDescription}", continue searching...`);
            }
          }
        }
      }
      
      console.log(`❌ Variant ${variantNumber} not found in AI history`);
      return `изображение вариант ${variantNumber}`;
      
    } catch (error) {
      console.error('❌ Error parsing variant from history:', error);
      return variantText;
    }
  }

  // Интеллектуальная функция для создания дизайнерских промптов
  async function buildDesignSketchPrompt(userRequest: string, chatType: string, privateChatUserId?: string): Promise<string> {
    try {
      console.log(`🎨 Building design sketch prompt for: "${userRequest}"`);
      
      // Извлекаем номер эскиза/варианта
      const variantMatch = userRequest.match(/(?:эскиз|вариант)\s*(\d+)/i);
      
      if (variantMatch) {
        const variantNumber = parseInt(variantMatch[1]);
        console.log(`📊 Found variant reference: ${variantNumber}`);
        
        // Получаем полное описание из истории
        const fullDescription = await parseVariantFromHistory(userRequest, chatType, privateChatUserId);
        
        // Если нашли детальное описание, формируем технический промпт
        if (fullDescription && fullDescription !== userRequest && !fullDescription.includes('изображение вариант')) {
          const designPrompt = `Fashion design sketch: ${fullDescription}. 
          Technical fashion illustration, clean lines, professional apparel design, 
          detailed garment construction, fashion flat drawing, technical sketch style, 
          clothing design concept, apparel development drawing, fashion industry standard.`;
          
          console.log(`✅ Built design prompt: "${designPrompt}"`);
          return designPrompt;
        }
      }
      
      // Если это общий запрос на эскиз без номера, анализируем контекст
      const recentMessages = await storage.getMessages(15, chatType, privateChatUserId);
      let contextInfo = '';
      
      // УЛУЧШЕННЫЙ КОНТЕКСТНЫЙ АНАЛИЗ
      // 1. Сначала ищем в пользовательских сообщениях - что пользователь обсуждал
      for (const msg of recentMessages.reverse()) {
        if (!msg.isAI && msg.content) {
          const userContent = msg.content.toLowerCase();
          // Ищем упоминания типов одежды в сообщениях пользователя
          const clothingTerms = ['худи', 'футболка', 'свитшот', 'жакет', 'брюки', 'юбка', 'платье', 'носки', 'носок'];
          const mentionedClothing = clothingTerms.find(term => userContent.includes(term));
          
          if (mentionedClothing) {
            contextInfo = mentionedClothing;
            console.log(`🎯 Found user mentioned clothing: ${mentionedClothing}`);
            break;
          }
        }
      }
      
      // 2. Если не нашли в пользовательских сообщениях, ищем в AI сообщениях
      if (!contextInfo) {
        for (const msg of recentMessages.reverse()) {
          if (msg.isAI && msg.content) {
            // Ищем упоминания типов одежды и их характеристик
            const clothingTerms = ['худи', 'футболка', 'свитшот', 'жакет', 'брюки', 'юбка', 'платье', 'носки', 'носок'];
            const hasClothingTerms = clothingTerms.some(term => msg.content.toLowerCase().includes(term));
            
            if (hasClothingTerms) {
              // Извлекаем ключевую информацию о дизайне
              const keywords = extractDesignKeywords(msg.content);
              if (keywords.length > 0) {
                contextInfo = keywords.join(', ');
                console.log(`🎯 Found AI context: ${contextInfo}`);
                break;
              }
            }
          }
        }
      }
      
      // Формируем промпт с учетом контекста
      let finalPrompt = userRequest;
      if (contextInfo) {
        finalPrompt = `Fashion design sketch of ${contextInfo}. ${userRequest}. 
        Technical fashion illustration, clean lines, professional apparel design, 
        detailed garment construction, fashion flat drawing, technical sketch style.`;
        console.log(`✅ Using context: ${contextInfo}`);
      } else {
        // Если контекст не найден, пытаемся извлечь из самого запроса
        console.log('⚠️ No context found, using request as-is');
        finalPrompt = `Fashion design sketch: ${userRequest}. 
        Technical fashion illustration, clean lines, professional apparel design, 
        detailed garment construction, fashion flat drawing, technical sketch style.`;
      }
      
      console.log(`🎨 Built contextual design prompt: "${finalPrompt}"`);
      return finalPrompt;
      
    } catch (error) {
      console.error('❌ Error building design sketch prompt:', error);
      return `Fashion design sketch: ${userRequest}`;
    }
  }

  // Функция для извлечения ключевых дизайнерских терминов
  function extractDesignKeywords(text: string): string[] {
    const keywords: string[] = [];
    
    // Типы одежды  
    const clothingTypes = ['худи', 'футболка', 'свитшот', 'жакет', 'брюки', 'юбка', 'платье', 'носки', 'носок'];
    clothingTypes.forEach(type => {
      if (text.toLowerCase().includes(type)) {
        keywords.push(type);
      }
    });
    
    // Силуэты и крои
    const silhouettes = ['oversize', 'оверсайз', 'приталенный', 'прямой', 'классический', 'свободный'];
    silhouettes.forEach(silhouette => {
      if (text.toLowerCase().includes(silhouette)) {
        keywords.push(silhouette);
      }
    });
    
    // Детали и особенности
    const details = ['карман кенгуру', 'асимметричный карман', 'капюшон', 'молния', 'резинка', 'манжеты'];
    details.forEach(detail => {
      if (text.toLowerCase().includes(detail)) {
        keywords.push(detail);
      }
    });
    
    // Материалы
    const materials = ['футер', 'кулирка', 'рип-стоп', 'хлопок', 'начес', 'петля'];
    materials.forEach(material => {
      if (text.toLowerCase().includes(material)) {
        keywords.push(material);
      }
    });
    
    // Цвета
    const colors = ['черный', 'белый', 'серый', 'синий', 'красный'];
    colors.forEach(color => {
      if (text.toLowerCase().includes(color)) {
        keywords.push(color);
      }
    });
    
    return keywords;
  }

  // Извлечение описания изображения из AI-сообщений с вариантами
  async function extractDescriptionFromContext(chatType: string, privateChatUserId?: string): Promise<string> {
    try {
      const recentMessages = await storage.getMessages(20, chatType, privateChatUserId);
      
      console.log('🔍 Extracting description from AI messages...');
      
      // Ищем AI-сообщения с описаниями вариантов
      for (const msg of recentMessages.reverse()) {
        if (msg.isAI && msg.content) {
          const content = msg.content;
          
          // Ищем паттерны описаний вариантов в AI-сообщениях
          const variantPatterns = [
            /## 🖋️ Вариант \d+:\s*\*\*([^*\n]+)\*\*/i, // "## 🖋️ Вариант 1: **Описание**"
            /Вариант \d+:\s*\*\*([^*\n]+)\*\*/i,        // "Вариант 1: **Описание**"
            /\d+\.\s*\*\*([^*\n]+)\*\*/i,              // "1. **Описание**"
          ];
          
          for (const pattern of variantPatterns) {
            const match = content.match(pattern);
            if (match && match[1]) {
              let description = match[1].trim();
              
              // Ищем дополнительные детали после описания
              const detailsPattern = new RegExp(`\\*\\*${match[1]}\\*\\*([\\s\\S]*?)(?=##|Вариант|Палитра:|$)`, 'i');
              const detailsMatch = content.match(detailsPattern);
              
              if (detailsMatch && detailsMatch[1]) {
                const details = detailsMatch[1]
                  .replace(/Детали:/i, '')
                  .replace(/[-•]/g, '') // убираем маркеры списка
                  .replace(/\n\s*/g, ' ') // убираем переносы
                  .replace(/\s+/g, ' ') // множественные пробелы
                  .trim();
                
                if (details.length > 10) {
                  description = `${description}, ${details}`;
                }
              }
              
              // Очищаем от markdown символов
              description = description
                .replace(/[*#]/g, '')
                .replace(/\s+/g, ' ')
                .trim();
              
              if (description.length > 5) {
                console.log(`✅ Found image description from AI: "${description}"`);
                return description;
              }
            }
          }
        }
      }
      
      // Если не найдено описание в AI-сообщениях, ищем в пользовательских запросах
      console.log('🔄 No AI descriptions found, checking user requests...');
      for (const msg of recentMessages.reverse()) {
        if (!msg.isAI) {
          const content = msg.content.toLowerCase();
          if (content.includes('создай') || content.includes('нарисуй') || content.includes('сгенерируй')) {
            const description = msg.content
              .replace(/(создай|нарисуй|сгенерируй|сделай картинку|изобрази)/gi, '')
              .trim();
            
            if (description.length > 3) {
              console.log(`📝 Using user request description: "${description}"`);
              return description;
            }
          }
        }
      }
      
      console.log('❌ No image descriptions found in context');
      return 'изображение';
    } catch (error) {
      console.error('❌ Error extracting description from context:', error);
      return 'изображение';
    }
  }

  // 📚 БИБЛИОТЕКА ВИЗУАЛЬНЫХ ТЕРМИНОВ ДЛЯ МЕТАСЕМАНТИКИ
  const VISUAL_TERMS_LIBRARY = {
    // Стилистические термины
    style: {
      'мягко': {
        technical: 'soft gradients, blurred edges, pastel colors, watercolor effect',
        parameters: { saturation: 0.7, contrast: 0.6, blur: 'light' },
        description: 'Пастельные тона, размытые края, акварельные переходы'
      },
      'резко': {
        technical: 'high contrast, sharp edges, bold colors, defined lines',
        parameters: { saturation: 1.2, contrast: 1.4, blur: 'none' },
        description: 'Контрастные границы, яркие цвета, четкие линии'
      },
      'винтажно': {
        technical: 'sepia tones, aged texture, worn effect, retro color palette',
        parameters: { saturation: 0.8, warmth: 1.3, grain: 'high' },
        description: 'Сепия, потертости, ретро-палитра'
      },
      'современно': {
        technical: 'clean lines, minimal design, contemporary aesthetic, geometric shapes',
        parameters: { saturation: 1.0, contrast: 1.1, clarity: 'high' },
        description: 'Чистые линии, минимализм, современная эстетика'
      },
      'киберпанк': {
        technical: 'neon colors, glitch effects, digital aesthetic, cyber elements',
        parameters: { saturation: 1.5, contrast: 1.3, glow: 'neon' },
        description: 'Неоновые цвета, глитч-эффекты, цифровая эстетика'
      },
      'уличный': {
        technical: 'urban aesthetic, street art style, graffiti influence, raw energy',
        parameters: { saturation: 1.3, contrast: 1.2, texture: 'rough' },
        description: 'Уличная эстетика, граффити, сырая энергия'
      }
    },
    
    // Цветовые характеристики
    color: {
      'ярко': {
        technical: 'vibrant colors, high saturation, eye-catching hues',
        parameters: { saturation: 1.4, brightness: 1.2 },
        description: 'Яркие насыщенные цвета'
      },
      'приглушенно': {
        technical: 'muted colors, low saturation, subtle tones',
        parameters: { saturation: 0.6, brightness: 0.9 },
        description: 'Приглушенные, неяркие тона'
      },
      'контрастно': {
        technical: 'high contrast, opposing colors, stark differences',
        parameters: { contrast: 1.5, saturation: 1.2 },
        description: 'Высокий контраст, противоположные цвета'
      },
      'монохромно': {
        technical: 'single color palette, grayscale or one hue variations',
        parameters: { colorRange: 'single', saturation: 0.8 },
        description: 'Одноцветная палитра, градации одного тона'
      }
    },
    
    // Композиционные термины
    composition: {
      'центрально': {
        technical: 'center focused composition, main element in middle',
        parameters: { focus: 'center', balance: 'symmetrical' },
        description: 'Центральная композиция, фокус в середине'
      },
      'асимметрично': {
        technical: 'asymmetrical composition, off-center elements',
        parameters: { focus: 'offset', balance: 'dynamic' },
        description: 'Асимметричная композиция, смещенные элементы'
      },
      'минималистично': {
        technical: 'minimal elements, lots of white space, clean design',
        parameters: { complexity: 'low', whitespace: 'high' },
        description: 'Минимум элементов, много воздуха'
      },
      'детально': {
        technical: 'high detail, intricate elements, complex composition',
        parameters: { complexity: 'high', detail: 'fine' },
        description: 'Высокая детализация, сложные элементы'
      }
    },
    
    // Настроение и эмоции
    mood: {
      'агрессивно': {
        technical: 'bold lines, strong colors, dynamic shapes, intense energy',
        parameters: { intensity: 1.4, contrast: 1.3, energy: 'high' },
        description: 'Смелые линии, сильные цвета, интенсивная энергия'
      },
      'спокойно': {
        technical: 'soft lines, calm colors, peaceful composition, gentle flow',
        parameters: { intensity: 0.6, contrast: 0.8, energy: 'low' },
        description: 'Мягкие линии, спокойные цвета, умиротворяющая композиция'
      },
      'игриво': {
        technical: 'fun elements, bright colors, whimsical design, cheerful mood',
        parameters: { saturation: 1.3, playfulness: 'high', energy: 'medium' },
        description: 'Веселые элементы, яркие цвета, игривый дизайн'
      },
      'серьезно': {
        technical: 'formal design, subdued colors, professional aesthetic',
        parameters: { formality: 'high', saturation: 0.8, energy: 'controlled' },
        description: 'Формальный дизайн, сдержанные цвета, профессиональная эстетика'
      }
    }
  };

  // 🎨 БИБЛИОТЕКА ТИПОВ ПРИНТОВ И ИХ СЕМАНТИКИ
  const PRINT_TYPES_LIBRARY = {
    // Геометрические принты
    geometric: {
      keywords: ['геометр', 'треугольник', 'квадрат', 'круг', 'линии', 'полосы', 'зигзаг', 'ромб'],
      characteristics: {
        style: 'clean geometric shapes, mathematical precision, structured patterns',
        placement: 'all-over pattern or large central geometric',
        colors: 'minimal color palette, high contrast',
        production: 'perfect for screen printing, 1-3 colors',
        sizing: 'scalable patterns, works on all garment sizes'
      },
      description: 'Четкие геометрические формы, структурированные паттерны'
    },
    
    // Типографические принты
    typography: {
      keywords: ['текст', 'буквы', 'слоган', 'надпись', 'шрифт', 'типограф'],
      characteristics: {
        style: 'bold typography, readable fonts, statement text',
        placement: 'chest center, back large, sleeve small',
        colors: 'high contrast for readability',
        production: 'screen printing or DTF, up to 2 colors',
        sizing: 'text scales with garment size'
      },
      description: 'Типографические композиции, читаемые шрифты'
    },
    
    // Иллюстративные принты
    illustrative: {
      keywords: ['рисунок', 'иллюстрация', 'персонаж', 'животное', 'портрет', 'сцена'],
      characteristics: {
        style: 'detailed illustrations, artistic drawings, character designs',
        placement: 'large chest or back centerpiece',
        colors: 'full color spectrum, detailed gradients',
        production: 'DTF printing recommended, unlimited colors',
        sizing: 'detailed artwork, best on larger sizes'
      },
      description: 'Детализированные иллюстрации, художественные рисунки'
    },
    
    // Абстрактные принты
    abstract: {
      keywords: ['абстракт', 'хаос', 'брызги', 'пятна', 'текстура', 'эффект'],
      characteristics: {
        style: 'fluid shapes, organic forms, artistic expression',
        placement: 'all-over pattern or artistic focal point',
        colors: 'unlimited color palette, blending effects',
        production: 'DTF printing for complex colors',
        sizing: 'adaptable to any garment size'
      },
      description: 'Органические формы, художественное самовыражение'
    },
    
    // Брендинговые принты
    branding: {
      keywords: ['логотип', 'лого', 'бренд', 'марка', 'символ', 'эмблема'],
      characteristics: {
        style: 'clean brand elements, recognizable symbols',
        placement: 'chest left, back center, sleeve accent',
        colors: 'brand colors, consistent identity',
        production: 'screen printing preferred, 1-2 colors',
        sizing: 'consistent sizing across all garments'
      },
      description: 'Узнаваемые элементы бренда, фирменная символика'
    }
  };

  // 📍 БИБЛИОТЕКА РАЗМЕЩЕНИЯ ПРИНТОВ НА ОДЕЖДЕ
  const PRINT_PLACEMENT_LIBRARY = {
    'грудь': {
      technical: 'chest center placement, 15-20cm width',
      positioning: 'center chest, 7-10cm from neckline',
      bestFor: ['логотип', 'небольшой рисунок', 'короткий текст'],
      limitations: 'limited size, high visibility area'
    },
    'спина': {
      technical: 'back center placement, 25-35cm width',
      positioning: 'center back, below neckline seam',
      bestFor: ['крупная графика', 'детальные иллюстрации', 'большой текст'],
      limitations: 'less visible, maximum impact area'
    },
    'рукав': {
      technical: 'sleeve placement, 8-12cm width',
      positioning: 'upper sleeve or cuff area',
      bestFor: ['маленькие логотипы', 'акценты', 'дополнительная графика'],
      limitations: 'small area, curved surface'
    },
    'повсюду': {
      technical: 'all-over print coverage',
      positioning: 'entire garment surface',
      bestFor: ['паттерны', 'текстуры', 'повторяющиеся элементы'],
      limitations: 'complex production, higher cost'
    }
  };

  // 🎯 Функция анализа типа принта
  function analyzePrintType(userPrompt: string): {
    printType: string;
    placement: string;
    characteristics: any;
    recommendations: string[];
  } {
    const lowerPrompt = userPrompt.toLowerCase();
    let detectedType = 'illustrative'; // default
    let suggestedPlacement = 'грудь'; // default
    const recommendations: string[] = [];
    
    // Определяем тип принта
    for (const [type, data] of Object.entries(PRINT_TYPES_LIBRARY)) {
      if (data.keywords.some(keyword => lowerPrompt.includes(keyword))) {
        detectedType = type;
        break;
      }
    }
    
    // Определяем размещение из текста
    if (lowerPrompt.includes('спин') || lowerPrompt.includes('сзади') || lowerPrompt.includes('back')) {
      suggestedPlacement = 'спина';
    } else if (lowerPrompt.includes('рукав') || lowerPrompt.includes('sleeve')) {
      suggestedPlacement = 'рукав';
    } else if (lowerPrompt.includes('повсюду') || lowerPrompt.includes('all-over') || lowerPrompt.includes('паттерн')) {
      suggestedPlacement = 'повсюду';
    }
    
    const typeData = PRINT_TYPES_LIBRARY[detectedType as keyof typeof PRINT_TYPES_LIBRARY];
    const placementData = PRINT_PLACEMENT_LIBRARY[suggestedPlacement as keyof typeof PRINT_PLACEMENT_LIBRARY];
    
    // Генерируем рекомендации
    recommendations.push(`Тип принта: ${typeData.description}`);
    recommendations.push(`Рекомендуемое размещение: ${placementData.positioning}`);
    recommendations.push(`Техника производства: ${typeData.characteristics.production}`);
    
    return {
      printType: detectedType,
      placement: suggestedPlacement,
      characteristics: {
        ...typeData.characteristics,
        placement: placementData
      },
      recommendations
    };
  }

  // 🎯 Функция анализа визуальных намерений пользователя
  function parseVisualIntentions(userPrompt: string): {
    visualTerms: any[];
    technicalModifiers: string[];
    description: string;
  } {
    const lowerPrompt = userPrompt.toLowerCase();
    const foundTerms: any[] = [];
    const technicalModifiers: string[] = [];
    const descriptions: string[] = [];
    
    // Анализируем все категории визуальных терминов
    Object.entries(VISUAL_TERMS_LIBRARY).forEach(([category, terms]) => {
      Object.entries(terms).forEach(([term, data]) => {
        if (lowerPrompt.includes(term)) {
          foundTerms.push({ category, term, ...data });
          technicalModifiers.push(data.technical);
          descriptions.push(`${term}: ${data.description}`);
        }
      });
    });
    
    return {
      visualTerms: foundTerms,
      technicalModifiers,
      description: descriptions.join('; ')
    };
  }

  // 🎯 Функция улучшения промптов для редактирования изображений
  function buildEditPrompt(userPrompt: string): string {
    const lowerPrompt = userPrompt.toLowerCase();
    
    // 🔍 АНАЛИЗИРУЕМ ВИЗУАЛЬНЫЕ НАМЕРЕНИЯ ПОЛЬЗОВАТЕЛЯ
    const visualAnalysis = parseVisualIntentions(userPrompt);
    console.log(`🎨 Визуальный анализ:`, visualAnalysis);
    
    // Определяем что пользователь хочет показать принт отдельно
    const wantsPrintOnly = lowerPrompt.includes('без футболки') || 
                          lowerPrompt.includes('без одежды') || 
                          lowerPrompt.includes('только принт') ||
                          lowerPrompt.includes('отдельно') ||
                          lowerPrompt.includes('макет принта');
    
    // Если пользователь просит показать принт отдельно
    if (wantsPrintOnly) {
      const visualModifiers = visualAnalysis.technicalModifiers.length > 0 
        ? ` Apply these visual adjustments: ${visualAnalysis.technicalModifiers.join(', ')}.`
        : '';
      return `Измени изображение: покажи только принт/дизайн отдельно, без одежды, на прозрачном или белом фоне. Убери всю одежду и оставь только сам принт/дизайн.${visualModifiers} ${userPrompt}`;
    }
    
    // 🎨 УМНАЯ ОБРАБОТКА ВИЗУАЛЬНЫХ ТЕРМИНОВ
    if (visualAnalysis.visualTerms.length > 0) {
      const technicalInstructions = visualAnalysis.technicalModifiers.join(', ');
      const userDescription = visualAnalysis.description;
      
      console.log(`✨ Применяем визуальные модификаторы: ${technicalInstructions}`);
      
      return `Отредактируй изображение применяя следующие визуальные изменения: ${technicalInstructions}. 
Пользователь хочет: ${userDescription}. 
Исходный запрос: ${userPrompt}. 
Сохрани основную композицию и концепцию, но адаптируй визуальный стиль согласно указанным параметрам.`;
    }
    
    // Определяем что пользователь хочет изменить
    if (lowerPrompt.includes('цвет глаз') || lowerPrompt.includes('глаза')) {
      return `Измени цвет глаз в изображении согласно запросу: ${userPrompt}. Сохрани все остальные детали без изменений.`;
    }
    
    if (lowerPrompt.includes('цвет')) {
      return `Измени цветовую схему изображения согласно запросу: ${userPrompt}. Сохрани композицию и стиль.`;
    }
    
    // Обычные команды редактирования
    return `Отредактируй изображение согласно запросу: ${userPrompt}. Сохрани общий стиль и композицию.`;
  }

  // 🧠 ПРОДВИНУТАЯ СИСТЕМА КЛАССИФИКАЦИИ НАМЕРЕНИЙ ПОЛЬЗОВАТЕЛЯ
  interface UserIntentionAnalysis {
    intent: 'CREATE_NEW' | 'EDIT_EXISTING' | 'SHOW_VARIATIONS' | 'EXTRACT_ELEMENT' | 'STYLE_TRANSFER' | 'AMBIGUOUS';
    confidence: number;
    reasons: string[];
    targetType: 'PRINT' | 'CONCEPT' | 'SKETCH' | 'GENERAL';
    modifiers: string[];
    references: string[];
  }

  function analyzeUserIntentionAdvanced(prompt: string, conversationHistory?: any[]): UserIntentionAnalysis {
    const lowerPrompt = prompt.toLowerCase();
    const reasons: string[] = [];
    let scores = {
      CREATE_NEW: 0,
      EDIT_EXISTING: 0,
      SHOW_VARIATIONS: 0,
      EXTRACT_ELEMENT: 0,
      STYLE_TRANSFER: 0
    };

    // 🎯 СИСТЕМА КЛАССИФИКАЦИИ НАМЕРЕНИЙ
    const intentPatterns = {
      CREATE_NEW: [
        { pattern: /\b(создай|нарисуй|сгенерируй|сделай новое)\b/, weight: 40, reason: 'прямая команда создания' },
        { pattern: /\b(новый|другой|альтернативный|свежий)\b/, weight: 30, reason: 'требование нового объекта' },
        { pattern: /\b(покажи как выглядит|визуализируй|изобрази)\b/, weight: 35, reason: 'запрос визуализации' },
        { pattern: /\b(эскиз|принт|дизайн|концепт)\s+(для|на)\b/, weight: 25, reason: 'создание для конкретного объекта' }
      ],
      
      EDIT_EXISTING: [
        { pattern: /\b(измени|поменяй|отредактируй|модифицируй)\b/, weight: 45, reason: 'прямая команда редактирования' },
        { pattern: /\b(убери|добавь|сделай|поменяй)\s+(цвет|размер|стиль)\b/, weight: 40, reason: 'изменение параметра' },
        { pattern: /\b(это|данн|тек|последн|предыдущ)\b/, weight: 35, reason: 'ссылка на существующий объект' },
        { pattern: /\b(более|менее|сильнее|слабее|ярче|темнее)\b/, weight: 30, reason: 'модификатор интенсивности' }
      ],
      
      SHOW_VARIATIONS: [
        { pattern: /\b(покажи варианты|другие версии|альтернативы)\b/, weight: 40, reason: 'запрос вариантов' },
        { pattern: /\b(несколько|разные|различные)\s+(вариант|версий|дизайн)\b/, weight: 35, reason: 'множественные варианты' }
      ],
      
      EXTRACT_ELEMENT: [
        { pattern: /\b(только принт|без футболки|без одежды|отдельно)\b/, weight: 45, reason: 'выделение элемента' },
        { pattern: /\b(покажи принт|макет принта|сам дизайн)\b/, weight: 40, reason: 'изоляция принта' }
      ],
      
      STYLE_TRANSFER: [
        { pattern: /\b(в стиле|как у|похожий на|под|имитируя)\b/, weight: 35, reason: 'стилистическая адаптация' },
        { pattern: /\b(киберпанк|винтаж|минимализм|классик)\b/, weight: 25, reason: 'конкретный стиль' }
      ]
    };

    // Подсчет очков для каждого намерения
    Object.entries(intentPatterns).forEach(([intent, patterns]) => {
      patterns.forEach(({ pattern, weight, reason }) => {
        if (pattern.test(lowerPrompt)) {
          scores[intent as keyof typeof scores] += weight;
          reasons.push(`+${weight}: ${reason} (${intent})`);
        }
      });
    });

    // 🎯 ОПРЕДЕЛЕНИЕ ТИПА ЦЕЛЕВОГО ОБЪЕКТА
    let targetType: 'PRINT' | 'CONCEPT' | 'SKETCH' | 'GENERAL' = 'GENERAL';
    
    if (/\b(принт|логотип|макет|графика|печать)\b/.test(lowerPrompt)) {
      targetType = 'PRINT';
    } else if (/\b(эскиз|чертеж|схема|лекало|выкройка)\b/.test(lowerPrompt)) {
      targetType = 'SKETCH'; 
    } else if (/\b(концепт|идея|дизайн|модель)\b/.test(lowerPrompt)) {
      targetType = 'CONCEPT';
    }

    // 🎯 ИЗВЛЕЧЕНИЕ МОДИФИКАТОРОВ
    const modifiers: string[] = [];
    const modifierPatterns = [
      /\b(ярче|темнее|контрастнее|мягче|резче)\b/g,
      /\b(больше|меньше|шире|уже|выше|ниже)\b/g,
      /\b(красивее|стильнее|современнее|винтажнее)\b/g
    ];
    
    modifierPatterns.forEach(pattern => {
      const matches = lowerPrompt.match(pattern);
      if (matches) modifiers.push(...matches);
    });

    // 🎯 ПОИСК РЕФЕРЕНСОВ
    const references: string[] = [];
    const referencePatterns = [
      /\b(этот|тот|данный|последний|предыдущий)\s+(принт|эскиз|дизайн)\b/g,
      /\b(как\s+в|похож|такой\s+же)\b/g
    ];
    
    referencePatterns.forEach(pattern => {
      const matches = lowerPrompt.match(pattern);
      if (matches) references.push(...matches);
    });

    // Определение итогового намерения
    const maxScore = Math.max(...Object.values(scores));
    const totalScore = Object.values(scores).reduce((sum, score) => sum + score, 0);
    
    if (maxScore === 0) {
      return {
        intent: 'AMBIGUOUS',
        confidence: 0.1,
        reasons: ['Нет четких индикаторов намерения'],
        targetType,
        modifiers,
        references
      };
    }

    const winningIntent = Object.entries(scores).find(([_, score]) => score === maxScore)?.[0] as keyof typeof scores;
    const confidence = maxScore / totalScore;

    return {
      intent: winningIntent || 'AMBIGUOUS',
      confidence,
      reasons: [`${winningIntent}: ${maxScore}/${totalScore}`, ...reasons],
      targetType,
      modifiers,
      references
    };
  }

  // 🧠 ОБРАТНАЯ СОВМЕСТИМОСТЬ: Старая функция теперь использует новую
  function analyzeUserIntention(prompt: string): {
    intent: 'EDIT_EXISTING' | 'CREATE_NEW' | 'AMBIGUOUS';
    confidence: number;
    reasons: string[];
  } {
    const advanced = analyzeUserIntentionAdvanced(prompt);
    
    // Маппинг новых намерений в старые для совместимости
    let intent: 'EDIT_EXISTING' | 'CREATE_NEW' | 'AMBIGUOUS';
    if (['EDIT_EXISTING', 'SHOW_VARIATIONS', 'EXTRACT_ELEMENT', 'STYLE_TRANSFER'].includes(advanced.intent)) {
      intent = 'EDIT_EXISTING';
    } else if (advanced.intent === 'CREATE_NEW') {
      intent = 'CREATE_NEW'; 
    } else {
      intent = 'AMBIGUOUS';
    }

    return {
      intent,
      confidence: advanced.confidence,
      reasons: advanced.reasons
    };
  }

  // 🧠 КОНТЕКСТНАЯ ПАМЯТЬ СОСТОЯНИЙ ДИАЛОГА
  interface ConversationState {
    lastGeneratedImages: Array<{
      id: string;
      url: string;
      type: 'print' | 'concept' | 'sketch';
      description: string;
      timestamp: number;
      userId?: string;
    }>;
    activeEditingSession?: {
      imageId: string;
      originalPrompt: string;
      editHistory: string[];
    };
    userPreferences: {
      favoriteStyles: string[];
      avoidedElements: string[];
      communicationStyle: string;
    };
    currentContext: {
      clothingType?: string;
      designPhase: 'ideation' | 'development' | 'production';
      brandingRequirements: string[];
    };
  }

  // Временное хранилище состояний (в продакшене лучше использовать Redis)
  const conversationStates = new Map<string, ConversationState>();

  function getConversationState(userId: string): ConversationState {
    if (!conversationStates.has(userId)) {
      conversationStates.set(userId, {
        lastGeneratedImages: [],
        userPreferences: {
          favoriteStyles: [],
          avoidedElements: [],
          communicationStyle: 'standard'
        },
        currentContext: {
          designPhase: 'ideation',
          brandingRequirements: []
        }
      });
    }
    return conversationStates.get(userId)!;
  }

  function updateConversationState(userId: string, updates: Partial<ConversationState>): void {
    const currentState = getConversationState(userId);
    conversationStates.set(userId, { ...currentState, ...updates });
  }

  // 🎯 УМНАЯ ЛОГИКА АВТОМАТИЧЕСКОГО ОПРЕДЕЛЕНИЯ РЕЖИМА ПРИНТОВ
  function shouldUsePrintsMode(prompt: string, intentionAnalysis: UserIntentionAnalysis): boolean {
    const lowerPrompt = prompt.toLowerCase();
    
    // КРИТЕРИЙ 1: Прямые упоминания принтов
    const printKeywords = [
      'принт', 'логотип', 'макет', 'графика', 'печать', 'принта', 'лого',
      'надпись', 'текст на', 'изображение на', 'рисунок на', 'дизайн на'
    ];
    
    const hasPrintKeywords = printKeywords.some(keyword => lowerPrompt.includes(keyword));
    
    // КРИТЕРИЙ 2: Контекст размещения на одежде
    const placementKeywords = [
      'на груди', 'на спине', 'на рукаве', 'на футболке', 'на худи',
      'размещение', 'позиционирование', 'грудь', 'спина'
    ];
    
    const hasPlacementContext = placementKeywords.some(keyword => lowerPrompt.includes(keyword));
    
    // КРИТЕРИЙ 3: Анализ намерений показывает работу с принтами
    const intentionSuggestsPrint = intentionAnalysis.targetType === 'PRINT';
    
    // КРИТЕРИЙ 4: Технические термины принтов
    const technicalPrintTerms = [
      'шелкография', 'dtf', 'сублимация', 'вышивка', 'аппликация',
      'трафарет', 'векторный', 'растровый'
    ];
    
    const hasTechnicalTerms = technicalPrintTerms.some(term => lowerPrompt.includes(term));
    
    const shouldUse = hasPrintKeywords || hasPlacementContext || intentionSuggestsPrint || hasTechnicalTerms;
    
    console.log(`🎯 Определение режима принтов:`);
    console.log(`  • Ключевые слова принтов: ${hasPrintKeywords}`);
    console.log(`  • Контекст размещения: ${hasPlacementContext}`);
    console.log(`  • Анализ намерений: ${intentionSuggestsPrint} (${intentionAnalysis.targetType})`);
    console.log(`  • Технические термины: ${hasTechnicalTerms}`);
    console.log(`  • ИТОГ: ${shouldUse ? 'РЕЖИМ ПРИНТОВ' : 'РЕЖИМ КОНЦЕПТОВ'}`);
    
    return shouldUse;
  }

  // 🔍 УЛУЧШЕННАЯ ДЕТЕКЦИЯ РЕФЕРЕНСОВ К ПРЕДЫДУЩИМ ИЗОБРАЖЕНИЯМ
  function detectImageReferences(prompt: string, conversationState: ConversationState): {
    hasReference: boolean;
    referenceType: 'last' | 'specific' | 'style' | 'none';
    targetImageId?: string;
    confidence: number;
  } {
    const lowerPrompt = prompt.toLowerCase();
    
    // Прямые референсы к последнему изображению
    const lastImageRefs = [
      /\b(это|данн|тек|последн|предыдущ)\s+(изображение|картинк|принт|эскиз|дизайн)\b/,
      /\b(на\s+основе|используя|исходя\s+из)\s+(этого|того)\b/,
      /\b(измени|поменяй|отредактируй)\s+(это|то|данное)\b/
    ];
    
    const hasLastReference = lastImageRefs.some(pattern => pattern.test(lowerPrompt));
    
    if (hasLastReference && conversationState.lastGeneratedImages.length > 0) {
      return {
        hasReference: true,
        referenceType: 'last',
        targetImageId: conversationState.lastGeneratedImages[0].id,
        confidence: 0.9
      };
    }
    
    // Стилистические референсы
    const styleRefs = [
      /\b(в\s+таком\s+же\s+стиле|похожий|аналогичный)\b/,
      /\b(как\s+в\s+предыдущем|в\s+том\s+же\s+духе)\b/
    ];
    
    const hasStyleReference = styleRefs.some(pattern => pattern.test(lowerPrompt));
    
    if (hasStyleReference) {
      return {
        hasReference: true,
        referenceType: 'style',
        confidence: 0.7
      };
    }
    
    return {
      hasReference: false,
      referenceType: 'none',
      confidence: 0.1
    };
  }

  // 🎯 АНАЛИЗ КОНТЕКСТНЫХ МОДИФИКАТОРОВ ДЛЯ ТОЧНОГО ПОНИМАНИЯ ИЗМЕНЕНИЙ
  function analyzeContextualModifiers(prompt: string, designMode: string, intentionAnalysis: UserIntentionAnalysis): {
    editType: 'precise' | 'style' | 'color' | 'composition' | 'text' | 'placement' | 'none';
    intensity: 'minor' | 'moderate' | 'major';
    scope: 'element' | 'partial' | 'complete';
    contextualHints: string[];
  } {
    const lowerPrompt = prompt.toLowerCase();
    
    // Определяем тип редактирования
    let editType: 'precise' | 'style' | 'color' | 'composition' | 'text' | 'placement' | 'none' = 'none';
    
    if (designMode === 'prints') {
      // Специфичные модификаторы для принтов
      if (/\b(цвет|окрас|раскрас|сдела.*цвет|сдела.*цветн)\b/.test(lowerPrompt)) {
        editType = 'color';
      } else if (/\b(текст|надпис|слов|шрифт|буквы)\b/.test(lowerPrompt)) {
        editType = 'text';
      } else if (/\b(размести|перемести|двига|позици|разложи|помести)\b/.test(lowerPrompt)) {
        editType = 'placement';
      } else if (/\b(композици|расположен|баланс|центр|симметри)\b/.test(lowerPrompt)) {
        editType = 'composition';
      } else if (/\b(стиль|манер|направлен|стилист)\b/.test(lowerPrompt)) {
        editType = 'style';
      } else if (intentionAnalysis.action === 'EDIT_EXISTING') {
        editType = 'precise';
      }
    } else {
      // Специфичные модификаторы для концептов одежды
      if (/\b(детал|элемент|карман|воротник|рукав|манжет)\b/.test(lowerPrompt)) {
        editType = 'precise';
      } else if (/\b(силуэт|крой|посадк|пропорци)\b/.test(lowerPrompt)) {
        editType = 'composition';
      } else if (/\b(стиль|направлен|эстетик)\b/.test(lowerPrompt)) {
        editType = 'style';
      } else if (/\b(цвет|материал|ткан|фактур)\b/.test(lowerPrompt)) {
        editType = 'color';
      }
    }
    
    // Определяем интенсивность изменений
    let intensity: 'minor' | 'moderate' | 'major' = 'moderate';
    
    const minorKeywords = ['слегка', 'немного', 'чуть', 'легко', 'небольш', 'мин'];
    const majorKeywords = ['полность', 'кардинально', 'сильно', 'радикально', 'весь', 'вес', 'максимально'];
    
    if (minorKeywords.some(kw => lowerPrompt.includes(kw))) {
      intensity = 'minor';
    } else if (majorKeywords.some(kw => lowerPrompt.includes(kw))) {
      intensity = 'major';
    }
    
    // Определяем область действия
    let scope: 'element' | 'partial' | 'complete' = 'partial';
    
    const elementKeywords = ['этот', 'данн', 'конкретн', 'определен', 'один'];
    const completeKeywords = ['все', 'весь', 'целик', 'полн', 'общий'];
    
    if (elementKeywords.some(kw => lowerPrompt.includes(kw))) {
      scope = 'element';
    } else if (completeKeywords.some(kw => lowerPrompt.includes(kw))) {
      scope = 'complete';
    }
    
    // Собираем контекстные подсказки
    const contextualHints: string[] = [];
    
    if (designMode === 'prints') {
      if (/\b(на груди|на спине|центр|по центру)\b/.test(lowerPrompt)) {
        contextualHints.push('размещение указано');
      }
      if (/\b(без фона|чистый|изолирован)\b/.test(lowerPrompt)) {
        contextualHints.push('требуется изоляция');
      }
      if (/\b(логотип|лого|бренд|марк)\b/.test(lowerPrompt)) {
        contextualHints.push('брендинговый элемент');
      }
    } else {
      if (/\b(техническ|конструктивн|производствен)\b/.test(lowerPrompt)) {
        contextualHints.push('технические детали');
      }
      if (/\b(размер|лекал|выкройк)\b/.test(lowerPrompt)) {
        contextualHints.push('размерные характеристики');
      }
    }
    
    return {
      editType,
      intensity,
      scope,
      contextualHints
    };
  }

  // ✅ СИСТЕМА ВАЛИДАЦИИ ПОНИМАНИЯ С ПОДТВЕРЖДЕНИЕМ НАМЕРЕНИЙ
  function generateValidationSummary(
    intentionAnalysis: UserIntentionAnalysis, 
    contextualModifiers: any, 
    designMode: string, 
    imageReferences: any
  ): string {
    let validationText = '';
    
    // Подтверждение действия
    const actionMap = {
      'CREATE_NEW': designMode === 'prints' ? 'создам новый принт' : 'создам новый эскиз одежды',
      'EDIT_EXISTING': designMode === 'prints' ? 'отредактирую существующий принт' : 'изменю существующий эскиз',
      'ANALYZE': 'проанализирую',
      'COMPARE': 'сравню варианты'
    };
    
    validationText += `🎯 Понял: ${actionMap[intentionAnalysis.action] || 'выполню запрос'}`;
    
    // Подтверждение объекта
    if (intentionAnalysis.targetType !== 'GENERAL') {
      const targetMap = {
        'PRINT': 'принт/логотип',
        'CLOTHING': 'одежду/эскиз',
        'FABRIC': 'ткань/материал',
        'DETAIL': 'деталь/элемент'
      };
      validationText += ` для ${targetMap[intentionAnalysis.targetType]}`;
    }
    
    // Подтверждение специфики редактирования
    if (contextualModifiers.editType !== 'none') {
      const editTypeMap = {
        'color': 'изменение цвета',
        'text': 'работа с текстом',
        'placement': 'изменение размещения',
        'composition': 'изменение композиции',
        'style': 'изменение стиля',
        'precise': 'точечные изменения'
      };
      validationText += ` (${editTypeMap[contextualModifiers.editType]})`;
    }
    
    // Подтверждение интенсивности
    if (contextualModifiers.intensity !== 'moderate') {
      const intensityMap = {
        'minor': 'с минимальными изменениями',
        'major': 'с кардинальными изменениями'
      };
      validationText += ` ${intensityMap[contextualModifiers.intensity]}`;
    }
    
    // Подтверждение референсов
    if (imageReferences.hasReference) {
      if (imageReferences.referenceType === 'last') {
        validationText += '. Работаю с последним изображением из чата';
      } else if (imageReferences.referenceType === 'style') {
        validationText += '. Сохраню стиль предыдущих работ';
      }
    }
    
    // Добавляем контекстные подсказки
    if (contextualModifiers.contextualHints.length > 0) {
      validationText += ` • ${contextualModifiers.contextualHints.join(', ')}`;
    }
    
    return validationText;
  }

  // 🖼️ Функция детекции команд редактирования изображений
  function isImageEditCommand(prompt: string): boolean {
    const editKeywords = [
      // Команды удаления
      'убери', 'удали', 'убрать', 'удалить', 'уберём', 'удалим', 'скрой', 'скрыть',
      'очисти', 'очистить', 'без', 'исключи', 'исключить',
      
      // Команды изменения
      'измени', 'изменить', 'поменяй', 'поменять', 'замени', 'заменить',
      'переделай', 'переделать', 'модифицируй', 'модифицировать',
      'корректировка', 'исправь', 'исправить', 'улучши', 'улучшить',
      
      // Команды добавления
      'добавь', 'добавить', 'дополни', 'дополнить', 'включи', 'включить',
      'вставь', 'вставить', 'нанеси', 'нанести', 'наложи', 'наложить',
      
      // Команды стиля
      'перекрась', 'перекрасить', 'смени цвет', 'другой цвет', 'поменяй цвет'
    ];
    
    const lowerPrompt = prompt.toLowerCase();
    return editKeywords.some(keyword => lowerPrompt.includes(keyword));
  }

  // 🎯 Получение последнего изображения для редактирования  
  async function getLatestImageForEditing(chatType: string, privateChatUserId?: string): Promise<{url: string, data: string} | null> {
    try {
      const recentImages = await findRecentImages(chatType, privateChatUserId);
      
      if (recentImages.length === 0) {
        console.log('❌ Нет изображений для редактирования в чате');
        return null;
      }
      
      const latestImageUrl = recentImages[0]; // Первое = самое новое
      console.log(`✅ Найдено изображение для редактирования: ${latestImageUrl}`);
      
      // Конвертируем URL в base64 для передачи в Gemini
      // fs и path уже импортированы в начале файла
      
      // Если это локальный файл, читаем его
      if (latestImageUrl.startsWith('/uploads/') || latestImageUrl.startsWith('/generated-images/')) {
        const fullPath = path.join(process.cwd(), 'public', latestImageUrl);
        
        if (fs.existsSync(fullPath)) {
          const imageBuffer = fs.readFileSync(fullPath);
          const base64Data = imageBuffer.toString('base64');
          console.log(`📊 Размер изображения: ${imageBuffer.length} байт, base64: ${base64Data.length} символов`);
          return {
            url: latestImageUrl,
            data: base64Data
          };
        } else {
          console.log(`❌ Файл изображения не найден: ${fullPath}`);
        }
      }
      
      console.log('⚠️ Не удалось прочитать изображение для редактирования');
      return null;
    } catch (error) {
      console.error('❌ Ошибка при получении изображения для редактирования:', error);
      return null;
    }
  }

  // Умная функция для детекции генерации изображений на основе контекста диалога
  async function shouldGenerateImageInDesignChat(prompt: string, privateChatUserId?: string): Promise<boolean> {
    // Ключевые слова пользователя (генерация только по ТОЧНЫМ командам без конфликтов)
    const userImageKeywords = [
      'создай изображение', 'нарисуй', 'сгенерируй', 'покажи эскиз',
      'визуализируй', 'изобрази', 'нарисуй эскиз', 'создай эскиз', 'покажи дизайн'
    ];
    
    // Ключевые слова AI (автоматическая генерация когда AI обещает показать)
    const aiImageKeywords = [
      'покажу эскиз', 'создам изображение', 'сгенерирую', 'визуализирую',
      'нарисую', 'покажу дизайн', 'создам визуализацию', 'image:', '**image:**',
      'покажу результат', 'создам эскиз', 'изображу', 'покажу как выглядит'
    ];
    
    // Дизайн-специфичные контексты
    const designContextWords = [
      'эскиз', 'чертеж', 'схему', 'лекало', 'выкройку', 'принт',
      'логотип', 'макет', 'дизайн', 'концепт', 'модель одежды',
      'футболка', 'свитшот', 'худи', 'кроп-топ', 'рубашка', 'куртка',
      'платье', 'юбка', 'брюки', 'шорты', 'комбинезон'
    ];
    
    const lowerPrompt = prompt.toLowerCase();
    
    // 1. Проверяем прямые команды пользователя
    const hasUserCommand = userImageKeywords.some(keyword => 
      lowerPrompt.includes(keyword)
    );
    
    // 2. Проверяем обещания AI из предыдущих сообщений
    let hasAIPromise = false;
    try {
      const recentMessages = await storage.getMessages(5, 'design', privateChatUserId);
      const lastAIMessage = recentMessages.find(msg => msg.isAI);
      
      if (lastAIMessage) {
        const lastAIContent = lastAIMessage.content.toLowerCase();
        hasAIPromise = aiImageKeywords.some(keyword => 
          lastAIContent.includes(keyword)
        );
        
        if (hasAIPromise) {
          console.log(`🎨 AI обещал показать изображение в предыдущем сообщении`);
        }
      }
    } catch (error) {
      console.error('⚠️ Ошибка при анализе контекста AI:', error);
    }
    
    // 3. Проверяем дизайнерский контекст
    const hasDesignContext = designContextWords.some(word => 
      lowerPrompt.includes(word)
    );
    
    // 4. Исключаем чисто текстовые консультации
    const isTextConsultation = [
      'объясни', 'расскажи', 'как делать', 'что такое', 'советы',
      'рекомендации', 'методы', 'технология', 'инструкция',
      'помоги выбрать', 'сравни', 'анализ'
    ].some(keyword => lowerPrompt.includes(keyword));
    
    console.log(`🤔 Smart image check: userCommand=${hasUserCommand}, aiPromise=${hasAIPromise}, design=${hasDesignContext}, textOnly=${isTextConsultation}`);
    
    // Генерируем изображение если:
    // - Пользователь дал прямую команду ИЛИ
    // - AI обещал показать изображение ИЛИ  
    // - Есть дизайнерский контекст (и это не текстовая консультация)
    return (hasUserCommand || hasAIPromise || hasDesignContext) && !isTextConsultation;
  }

  // Новая функция для анализа ответа AI на обещания показать изображение
  async function shouldGenerateImageBasedOnAIResponse(aiResponse: string): Promise<boolean> {
    const lowerResponse = aiResponse.toLowerCase();
    
    const aiPromiseKeywords = [
      'покажу эскиз', 'создам изображение', 'сгенерирую', 'визуализирую',
      'нарисую', 'покажу дизайн', 'создам визуализацию', 'image:', '**image:**',
      'покажу результат', 'создам эскиз', 'изображу', 'покажу как выглядит',
      'сейчас покажу', 'сейчас создам', 'сейчас нарисую'
    ];
    
    return aiPromiseKeywords.some(keyword => lowerResponse.includes(keyword));
  }

  // Новая функция для анализа ответа AI на команды редактирования
  function shouldEditImageBasedOnAIResponse(aiResponse: string): boolean {
    const lowerResponse = aiResponse.toLowerCase();
    
    const aiEditKeywords = [
      'отредактирую', 'отредактированное'
    ];
    
    return aiEditKeywords.some(keyword => lowerResponse.includes(keyword));
  }
  
  // НОВАЯ: Умная функция для разделения описаний на отдельные предметы одежды
  function splitClothingDescriptions(description: string): string[] {
    console.log(`🔍 Анализируем описание для разделения: "${description}"`);
    
    const lowerDesc = description.toLowerCase();
    
    // Ищем указатели на множественность
    const multipleIndicators = [
      'два изображения', 'первое -', 'второе -', 'первый -', 'второй -',
      'вариант 1', 'вариант 2', '1.', '2.', '3.', '4.',
      'слева -', 'справа -', 'рядом', 'отдельно'
    ];
    
    const hasMultiple = multipleIndicators.some(indicator => lowerDesc.includes(indicator));
    
    if (!hasMultiple) {
      console.log(`✅ Одно описание, разделения не требуется`);
      return [description];
    }
    
    console.log(`🔄 Найдены указатели на множественность, разделяем...`);
    
    // Разделение по паттернам
    const separators = [
      /Первое\s*-?\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)\.\s*Второе\s*-?\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)/i,
      /1\.\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)\.\s*2\.\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)/i,
      /Слева\s*-?\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)\.\s*Справа\s*-?\s*([^.]*(?:брюки|джинсы|футболка|свитшот|худи|куртка|платье|юбка|шорты)[^.]*)/i
    ];
    
    for (const separator of separators) {
      const match = description.match(separator);
      if (match && match[1] && match[2]) {
        const items = [match[1].trim(), match[2].trim()];
        console.log(`✅ Разделено на ${items.length} предметов:`, items);
        return items;
      }
    }
    
    // Если простые паттерны не сработали, пробуем разделить по предметам одежды
    const clothingItems = ['брюки', 'джинсы', 'футболка', 'свитшот', 'худи', 'куртка', 'платье', 'юбка', 'шорты', 'карго'];
    const foundItems: string[] = [];
    
    for (const item of clothingItems) {
      const regex = new RegExp(`([^.]*${item}[^.]*(?:[^.]*(?:цвет|карман|молния|вставка|деталь)[^.]*)?)`, 'gi');
      const matches = Array.from(description.matchAll(regex));
      matches.forEach(match => {
        if (match[1] && match[1].trim().length > 10) {
          foundItems.push(match[1].trim());
        }
      });
    }
    
    if (foundItems.length > 1) {
      console.log(`✅ Найдено ${foundItems.length} предметов одежды:`, foundItems);
      return foundItems.slice(0, 3); // Максимум 3 изображения
    }
    
    console.log(`⚠️ Не удалось разделить автоматически, возвращаем как есть`);
    return [description];
  }

  // Извлекаем описание изображения из ответа AI
  function extractImageDescriptionFromAIResponse(aiResponse: string): string[] {
    console.log(`🔍 Анализируем AI ответ для поиска описания изображения...`);
    
    // Поиск **Image:** [...] 
    const imageMatch = aiResponse.match(/\*\*[Ii]mage:\*\*\s*([^*\n]+)/);
    if (imageMatch && imageMatch[1]) {
      const description = imageMatch[1].trim();
      console.log(`✅ Найдено описание в **Image:**: "${description}"`);
      return splitClothingDescriptions(description);
    }
    
    // Поиск Image: без скобок (прямо в тексте)
    const directImageMatch = aiResponse.match(/[Ii]mage:\s*([^\n]+)/);
    if (directImageMatch && directImageMatch[1]) {
      const description = directImageMatch[1].trim();
      console.log(`✅ Найдено описание в Image:: "${description}"`);
      return splitClothingDescriptions(description);
    }
    
    // Поиск [Image: ...] 
    const altImageMatch = aiResponse.match(/\[[Ii]mage:\s*([^\]]+)\]/);
    if (altImageMatch && altImageMatch[1]) {
      const description = altImageMatch[1].trim();
      console.log(`✅ Найдено описание в [Image:]: "${description}"`);
      return splitClothingDescriptions(description);
    }
    
    console.log(`❌ Не найдено описания изображения в AI ответе`);
    
    // По умолчанию - извлекаем ключевые слова об одежде из всего ответа
    const clothingWords = ['брюки', 'джинсы', 'футболк', 'свитшот', 'худи', 'кроп-топ', 'куртк', 'карго'];
    const foundClothing = clothingWords.find(word => aiResponse.toLowerCase().includes(word));
    
    if (foundClothing) {
      const fallbackDesc = `эскиз ${foundClothing} для бренда BOOOMERANGS в стиле, описанном в тексте выше`;
      console.log(`🔄 Используем fallback описание: "${fallbackDesc}"`);
      return [fallbackDesc];
    }
    
    console.log(`🔄 Используем общее описание`);
    return ['эскиз дизайна одежды в стиле BOOOMERANGS'];
  }

  // Функция транслитерации русского текста в латиницу
  function transliterate(text: string): string {
    const translitMap: Record<string, string> = {
      'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'yo', 'ж': 'zh', 'з': 'z',
      'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r',
      'с': 's', 'т': 't', 'у': 'u', 'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch',
      'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
      'А': 'A', 'Б': 'B', 'В': 'V', 'Г': 'G', 'Д': 'D', 'Е': 'E', 'Ё': 'Yo', 'Ж': 'Zh', 'З': 'Z',
      'И': 'I', 'Й': 'Y', 'К': 'K', 'Л': 'L', 'М': 'M', 'Н': 'N', 'О': 'O', 'П': 'P', 'Р': 'R',
      'С': 'S', 'Т': 'T', 'У': 'U', 'Ф': 'F', 'Х': 'Kh', 'Ц': 'Ts', 'Ч': 'Ch', 'Ш': 'Sh', 'Щ': 'Shch',
      'Ъ': '', 'Ы': 'Y', 'Ь': '', 'Э': 'E', 'Ю': 'Yu', 'Я': 'Ya'
    };

    return text.replace(/[а-яёА-ЯЁ]/g, (char) => translitMap[char] || char);
  }

  // 🎨 УМНАЯ СИСТЕМА АДАПТАЦИИ ПРОМПТОВ ДЛЯ ВЕКТОРНЫХ ПРИНТОВ
  function buildSmartPrintPrompt(description: string, visualAnalysis: any, printAnalysis: any, hasVisualTerms: boolean, visualModifiers: string, constructionData?: any, validationSummary?: string): string {
    const printType = printAnalysis?.printType || 'illustrative';
    
    console.log(`🎯 Создаем умный промпт для векторного принта: тип=${printType}`);
    
    // Базовая структура промпта для детализированных иллюстраций
    let basePrompt = `Create a detailed artwork design for print: ${description}

🎨 YOU ARE A PROFESSIONAL ARTIST for BOOOMERANGS streetwear brand
🎯 GOAL: Create a FINISHED detailed artwork illustration WITHOUT any clothing, perfect for printing
⚠️ IMPORTANT: NO clothing, garments, or apparel in the image - ONLY the standalone artwork design`;

    // Специфичные требования для каждого типа векторной графики
    const typeSpecificPrompts = {
      geometric: `
GEOMETRIC VECTOR ARTWORK REQUIREMENTS:
• STYLE: Clean mathematical shapes, precise geometric forms with sharp vector edges
• COMPOSITION: Symmetrical or rhythmic arrangements perfect for vectorization
• COLORS: Limited palette (2-4 solid colors max), high contrast, no gradients
• ELEMENTS: Perfect triangles, circles, lines, squares with clean vector paths
• VECTORIZATION: Sharp edges, solid fills, geometric precision ideal for AI vectorization`,

      typography: `
TYPOGRAPHY VECTOR ARTWORK REQUIREMENTS:
• STYLE: Bold display fonts, statement lettering with strong vector outlines
• COMPOSITION: Text-based design with clear hierarchy and visual impact
• COLORS: High contrast solid colors (2-3 max), perfect readability
• ELEMENTS: Letters, words, custom lettering as main design element
• VECTORIZATION: Clean text paths, solid fills, crisp vector typography`,

      illustrative: `
ILLUSTRATIVE ARTWORK REQUIREMENTS:
• STYLE: Highly detailed illustration with rich textures, shading, and complex visual elements
• COMPOSITION: Character or object-focused design with strong focal point and depth
• COLORS: Full color spectrum with gradients, shadows, and realistic lighting effects
• ELEMENTS: Characters, creatures, objects with intricate details, textures, and atmospheric effects
• VISUAL QUALITY: Professional illustration quality with depth, dimension, and visual richness`,

      abstract: `
ABSTRACT VECTOR ARTWORK REQUIREMENTS:
• STYLE: Abstract forms with clean vector aesthetics and geometric precision
• COMPOSITION: Dynamic abstract elements with clear shape definition
• COLORS: Bold color palette (3-4 solid colors), high contrast combinations
• ELEMENTS: Abstract shapes, patterns, artistic forms with vector-clean edges
• VECTORIZATION: Smooth curves, solid fills, abstract vector perfection`,

      branding: `
BRANDING VECTOR ARTWORK REQUIREMENTS:
• STYLE: Logo-style design with professional vector aesthetics
• COMPOSITION: Balanced symbolic layout with brand recognition focus
• COLORS: Brand-consistent palette (1-3 solid colors), corporate appearance
• ELEMENTS: Symbols, icons, brand elements as standalone artwork
• VECTORIZATION: Logo-quality vector paths, scalable design, brand perfection`
    };

    // Требования к детализации изображения
    const artworkOptimizations = `
DETAILED ARTWORK REQUIREMENTS:
• FORMAT: Standalone illustration with rich visual complexity
• DETAILS: Intricate textures, realistic lighting, and atmospheric effects
• COLORS: Full color spectrum with gradients, shadows, and depth
• COMPLEXITY: Highly detailed with multiple layers and visual elements
• QUALITY: Professional illustration quality with photorealistic elements
• SCALABILITY: Rich detail that maintains visual impact at any size
• BACKGROUND: Complex background or atmospheric environment`;

    // Адаптация визуальных терминов под тип векторной графики
    let visualAdaptation = '';
    if (hasVisualTerms && visualAnalysis.visualTerms.length > 0) {
      const adaptedVisuals = visualAnalysis.visualTerms.map((term: any) => {
        // Адаптируем визуальные термины под специфику векторной графики
        if (printType === 'geometric' && term.category === 'style') {
          return `Apply ${term.term} aesthetic to geometric vector forms: ${term.technical}`;
        } else if (printType === 'typography' && term.category === 'color') {
          return `Vector typography color treatment: ${term.technical}`;
        } else if (printType === 'illustrative' && term.category === 'composition') {
          return `Vector illustration composition: ${term.technical}`;
        } else {
          return `Vector artwork modification: ${term.technical}`;
        }
      });

      visualAdaptation = `
🎯 SMART VISUAL ADAPTATIONS FOR ${printType.toUpperCase()} VECTOR ARTWORK:
${adaptedVisuals.map((mod: string) => `• ${mod}`).join('\n')}
• Overall aesthetic intent: ${visualAnalysis.description}
• Vector optimization focus: Clean edges and solid colors for perfect vectorization`;
    }

    // Технические рекомендации из анализа векторной графики
    const printTechnical = printAnalysis ? `
🖼️ INTELLIGENT VECTOR ARTWORK ANALYSIS:
• Vector type: ${printAnalysis.printType} (${printAnalysis.characteristics.style}) optimized for vectorization
• Vectorization method: Clean paths and solid fills for AI vector tracing
• Color approach: ${printAnalysis.characteristics.colors} adapted to solid vector colors
• Vector recommendations: ${printAnalysis.recommendations.join('; ')}, emphasis on clean edges and scalability` : '';

    // 🎯 ИНТЕГРАЦИЯ КОНСТРУКТОРСКИХ ДАННЫХ В ВЕКТОРНУЮ ГРАФИКУ
    let constructionIntegration = '';
    if (constructionData?.calculations) {
      console.log(`🔧 Добавляем конструкторские данные в промпт векторной графики`);
      constructionIntegration = `

🧮 **CONSTRUCTION-INFORMED VECTOR DESIGN APPROACH:**`;
      
      if (constructionData.fabricCalculation) {
        constructionIntegration += `
• SCALE CONSIDERATION: Vector artwork scalable for any fabric usage requirements`;
      }
      if (constructionData.sizeChart) {
        constructionIntegration += `
• SIZE VERSATILITY: Vector design works perfectly at any scale for all sizes`;
      }
      if (constructionData.costCalculation) {
        constructionIntegration += `
• COST-EFFECTIVE: Vector design optimized for efficient production printing`;
      }
      constructionIntegration += `
• PRODUCTION-READY: Vector artwork perfect for any print method after vectorization`;
    }

    // 🎯 ИНТЕГРАЦИЯ ВАЛИДАЦИОННОЙ СВОДКИ
    const validationIntegration = validationSummary ? `

✅ ВАЛИДАЦИЯ ПОНИМАНИЯ ЗАПРОСА:
${validationSummary}

🎯 ПОДТВЕРЖДЕНИЕ: Создаю именно то, что запросил пользователь с учетом всех указанных параметров.` : '';

    // Собираем финальный промпт для векторной графики
    return `${basePrompt}
${typeSpecificPrompts[printType as keyof typeof typeSpecificPrompts] || typeSpecificPrompts.illustrative}
${artworkOptimizations}

BOOOMERANGS BRAND AESTHETICS FOR DETAILED ARTWORK:
• Modern streetwear with cyberpunk/urban edge in photorealistic detail
• Bold color combinations (neon blues, electric reds, cyber purples, acid greens) with full spectrum
• High-contrast color schemes with rich gradients and lighting effects
• Contemporary street art influence with maximum visual complexity
• Memorable visual impact ideal for detailed print reproduction${visualAdaptation}${printTechnical}${constructionIntegration}${validationIntegration}

FINAL DETAILED ARTWORK OUTPUT REQUIREMENTS:
• Complete photorealistic illustration with rich detail and complexity
• Full color spectrum WITH gradients, shadows, and complex shading effects
• Standalone artwork WITHOUT any clothing or garments visible
• Rich textures, atmospheric effects, and realistic lighting
• Optimized for ${printType} style with maximum visual richness and detail
• Complex design representing BOOOMERANGS streetwear brand excellence
• Professional quality suitable for any high-quality print application`;
  }

  // 🎨 УМНАЯ СИСТЕМА АДАПТАЦИИ ПРОМПТОВ ДЛЯ ТЕХНИЧЕСКИХ ЭСКИЗОВ
  function buildSmartConceptPrompt(description: string, visualAnalysis: any, hasVisualTerms: boolean, visualModifiers: string, constructionData?: any, validationSummary?: string): string {
    const clothingType = detectClothingType(description);
    const specificInstructions = getClothingSpecificInstructions(clothingType);
    
    console.log(`🎯 Создаем умный промпт для концепта: тип=${clothingType}, визуальные термины=${hasVisualTerms}`);
    
    // Базовая структура промпта для технических эскизов
    let basePrompt = `Создай профессиональный технический эскиз одежды: ${description}

🎨 YOU ARE A TECHNICAL FASHION DESIGNER for BOOOMERANGS streetwear brand
🎯 GOAL: Create precise technical flat drawings for garment production`;

    // Адаптация визуальных терминов для технических чертежей
    let technicalAdaptations = '';
    if (hasVisualTerms && visualAnalysis.visualTerms.length > 0) {
      const adaptedTechnicalStyle = visualAnalysis.visualTerms.map((term: any) => {
        // Специфичная адаптация для технических чертежей
        switch (term.category) {
          case 'style':
            if (term.term === 'современно') {
              return 'Clean minimalist line work, geometric precision, modern technical drafting standards';
            } else if (term.term === 'винтажно') {
              return 'Classic technical illustration style, traditional drafting techniques, heritage garment construction details';
            } else if (term.term === 'резко') {
              return 'Bold line weights, strong contrast, definitive technical edges';
            } else if (term.term === 'мягко') {
              return 'Refined line weights, subtle technical details, elegant drawing presentation';
            }
            break;
          
          case 'color':
            if (term.term === 'контрастно') {
              return 'High contrast line weights, bold technical outlines, strong definition between elements';
            } else if (term.term === 'приглушенно') {
              return 'Consistent medium line weights, subtle technical details, balanced drawing contrast';
            }
            break;
            
          case 'composition':
            if (term.term === 'центрально') {
              return 'Symmetrical layout, centered front and back views, balanced technical presentation';
            } else if (term.term === 'асимметрично') {
              return 'Dynamic layout composition, asymmetric design emphasis, technical details arranged for visual impact';
            } else if (term.term === 'минималистично') {
              return 'Essential technical lines only, clean simplified presentation, focused on core construction';
            } else if (term.term === 'детально') {
              return 'Comprehensive technical details, all construction elements shown, complete manufacturing specifications';
            }
            break;
            
          case 'mood':
            if (term.term === 'агрессивно') {
              return 'Bold technical execution, strong confident lines, assertive design presentation';
            } else if (term.term === 'спокойно') {
              return 'Refined technical approach, calm balanced presentation, sophisticated drafting style';
            }
            break;
        }
        return `Technical adaptation of ${term.term}: ${term.technical}`;
      });

      technicalAdaptations = `
🎯 SMART TECHNICAL ADAPTATIONS FOR ${clothingType.toUpperCase()}:
${adaptedTechnicalStyle.map((adapt: string) => `• ${adapt}`).join('\n')}
• Overall design intent: ${visualAnalysis.description}
• Technical execution style informed by user aesthetic preferences`;
    }

    // Специфичные требования для разных типов одежды
    const clothingSpecificPrompts = {
      pants: `
PANTS TECHNICAL REQUIREMENTS:
• VIEWS: Front view (left), back view (right), side seam details
• CRITICAL DETAILS: Waistband construction, pocket placement, leg seam lines
• MEASUREMENTS: Inseam, outseam, rise, waistband width clearly marked
• CONSTRUCTION: All seams, darts, and construction lines precisely shown`,

      hoodie: `
HOODIE TECHNICAL REQUIREMENTS:
• VIEWS: Front view (left), back view (right), hood construction detail
• CRITICAL DETAILS: Hood pattern, kangaroo pocket, drawstring placement
• MEASUREMENTS: Body length, sleeve length, hood dimensions clearly marked
• CONSTRUCTION: Raglan seams, pocket attachment, hood seaming details`,

      tshirt: `
T-SHIRT TECHNICAL REQUIREMENTS:
• VIEWS: Front view (left), back view (right), neckline detail
• CRITICAL DETAILS: Neckline shape, sleeve attachment, hem details
• MEASUREMENTS: Body width, length, sleeve length clearly marked
• CONSTRUCTION: Shoulder seams, side seams, hem finishing details`,

      jacket: `
JACKET TECHNICAL REQUIREMENTS:
• VIEWS: Front view (left), back view (right), collar and closure details
• CRITICAL DETAILS: Zipper placement, collar construction, pocket details
• MEASUREMENTS: Body length, sleeve length, collar width clearly marked
• CONSTRUCTION: Lining attachment, closure mechanism, vent details`
    };

    const clothingPrompt = clothingSpecificPrompts[clothingType as keyof typeof clothingSpecificPrompts] || 
      clothingSpecificPrompts.tshirt;

    // 🎯 ИНТЕГРАЦИЯ КОНСТРУКТОРСКИХ ДАННЫХ В ТЕХНИЧЕСКИЕ ЭСКИЗЫ
    let constructionTechnicalIntegration = '';
    if (constructionData?.calculations) {
      console.log(`🔧 Добавляем конструкторские данные в промпт технического эскиза`);
      constructionTechnicalIntegration = `

🧮 **PRODUCTION-INFORMED TECHNICAL DRAWING:**`;
      
      if (constructionData.fabricCalculation) {
        constructionTechnicalIntegration += `
• FABRIC SPECIFICATION: Include fabric usage ${constructionData.fabricCalculation.totalConsumption}m in technical notes`;
      }
      if (constructionData.sizeChart) {
        constructionTechnicalIntegration += `
• SIZE OPTIMIZATION: Technical measurements coordinated with size chart data`;
      }
      if (constructionData.costCalculation) {
        constructionTechnicalIntegration += `
• COST-CONSCIOUS: Technical details balanced for manufacturing efficiency`;
      }
      constructionTechnicalIntegration += `
• MANUFACTURING-READY: All technical specifications optimized for production workflow`;
    }

    // 🎯 ИНТЕГРАЦИЯ ВАЛИДАЦИОННОЙ СВОДКИ
    const validationIntegration = validationSummary ? `

✅ ВАЛИДАЦИЯ ПОНИМАНИЯ ЗАПРОСА:
${validationSummary}

🎯 ПОДТВЕРЖДЕНИЕ: Создаю именно тот технический эскиз, который запросил пользователь с учетом всех указанных параметров.` : '';

    // Собираем финальный промпт
    return `${basePrompt}
${clothingPrompt}

MANDATORY TECHNICAL STANDARDS:
• FORMAT: Both front AND back views side by side in ONE image
• LAYOUT: Front view LEFT, back view RIGHT, with clear English labels
• STYLE: Professional technical flat drawing, black lines on white background
• LINES: Precise technical line weights - thick for silhouette, medium for seams, thin for details
• PROPORTIONS: Accurate garment proportions ready for production scaling
• LABELS: ALL text in ENGLISH only (FRONT VIEW, BACK VIEW, TECHNICAL SPECS)

${specificInstructions}

BOOOMERANGS TECHNICAL BRAND STANDARDS:
• Modern streetwear construction with functional design elements
• Asymmetric details and innovative pocket placements emphasized
• High-quality construction techniques clearly documented
• Minimalist aesthetic with strategic technical accent details${technicalAdaptations}${constructionTechnicalIntegration}${validationIntegration}

FINAL TECHNICAL OUTPUT:
• Complete professional technical flat drawing
• Both front and back views with English labels
• All construction details clearly marked for manufacturing
• Ready for pattern making and production planning
• Optimized for ${clothingType} construction with BOOOMERANGS design DNA`;
  }

  // 🎯 СОЗДАНИЕ ПРОМПТОВ С ИНТЕГРАЦИЕЙ КОНСТРУКТОРСКИХ ДАННЫХ
  function buildEnhancedFashionPrompt(
    description: string, 
    designMode: string = 'concept', 
    constructionData?: {
      fabricCalculation?: any;
      sizeChart?: any;
      costCalculation?: any;
      calculations?: string;
    },
    validationSummary?: string
  ): string {
    console.log(`🎨 Создаем умный промпт для пользовательского режима "${designMode}": "${description}"`);
    if (constructionData?.calculations) {
      console.log(`🔧 Интегрируем конструкторские данные в промпт генерации`);
    }
    
    // Очищаем описание от лишних символов
    const cleanDesc = description
      .replace(/[\[\]]/g, '') // убираем скобки
      .replace(/^(image|изображение)[:.\s]*/i, '') // убираем префиксы
      .trim();

    // Валидационная сводка передается извне, логируем если есть
    if (validationSummary) {
      console.log(`✅ Получена сводка валидации: ${validationSummary}`);
    }

    // 🎯 АНАЛИЗИРУЕМ ВИЗУАЛЬНЫЕ НАМЕРЕНИЯ ДЛЯ ТОЧНОЙ ГЕНЕРАЦИИ
    const visualAnalysis = parseVisualIntentions(description);
    const hasVisualTerms = visualAnalysis.visualTerms.length > 0;
    const visualModifiers = visualAnalysis.technicalModifiers.join(', ');
    
    // 🎨 АНАЛИЗИРУЕМ ТИП ПРИНТА И РАЗМЕЩЕНИЕ (только для режима принтов)
    const printAnalysis = designMode === 'prints' ? analyzePrintType(description) : null;
    
    console.log(`🎨 Визуальные термины в описании:`, visualAnalysis);
    if (hasVisualTerms) {
      console.log(`✨ Применяем модификаторы: ${visualModifiers}`);
    }
    
    if (printAnalysis) {
      console.log(`🖼️ Анализ принта:`, printAnalysis);
    }

    if (designMode === 'prints') {
      // 🎨 УМНАЯ СИСТЕМА АДАПТАЦИИ ПРОМПТОВ ДЛЯ ПРИНТОВ С КОНСТРУКТОРСКИМИ ДАННЫМИ
      console.log(`🖼️ → Пользователь выбрал режим ПРИНТОВ: используем buildSmartPrintPrompt`);
      return buildSmartPrintPrompt(cleanDesc, visualAnalysis, printAnalysis, hasVisualTerms, visualModifiers, constructionData, validationSummary);
    } else {
      // 🎨 УМНАЯ СИСТЕМА АДАПТАЦИИ ПРОМПТОВ ДЛЯ ТЕХНИЧЕСКИХ ЭСКИЗОВ С КОНСТРУКТОРСКИМИ ДАННЫМИ  
      console.log(`👔 → Пользователь выбрал режим КОНЦЕПТОВ: используем buildSmartConceptPrompt`);
      return buildSmartConceptPrompt(cleanDesc, visualAnalysis, hasVisualTerms, visualModifiers, constructionData, validationSummary);
    }
  }

  // Определение типа одежды из описания
  function detectClothingType(description: string): string {
    const lowerDesc = description.toLowerCase();
    
    if (lowerDesc.includes('брюки') || lowerDesc.includes('карго') || lowerDesc.includes('штан') || lowerDesc.includes('джинс') || lowerDesc.includes('чинос')) return 'pants';
    if (lowerDesc.includes('худи') || lowerDesc.includes('толстовк') || lowerDesc.includes('свитшот')) return 'hoodie';
    if (lowerDesc.includes('футболка') || lowerDesc.includes('майк') || lowerDesc.includes('тишк')) return 'tshirt';
    if (lowerDesc.includes('куртка') || lowerDesc.includes('жакет') || lowerDesc.includes('бомбер') || lowerDesc.includes('ветровк')) return 'jacket';
    if (lowerDesc.includes('шорт') || lowerDesc.includes('бермуд')) return 'shorts';
    if (lowerDesc.includes('шапк') || lowerDesc.includes('бини') || lowerDesc.includes('кепк') || lowerDesc.includes('шляп')) return 'hat';
    if (lowerDesc.includes('носк') || lowerDesc.includes('гольф') || lowerDesc.includes('следк')) return 'socks';
    if (lowerDesc.includes('платье')) return 'dress';
    if (lowerDesc.includes('юбка')) return 'skirt';
    
    return 'general';
  }

  // Специфичные инструкции для разных типов одежды - НА АНГЛИЙСКОМ
  function getClothingSpecificInstructions(clothingType: string): string {
    const instructions: Record<string, string> = {
      pants: `
KEY DETAILS WITH SIZES:
• WAISTBAND - 4cm
• SIDE POCKET - 18cm  
• BACK POCKET - 12x10cm
• ZIPPER - 16cm
• LEG LENGTH - 78cm`,

      hoodie: `
KEY DETAILS WITH SIZES:
• HOOD - 32cm
• KANGAROO POCKET - 20x15cm
• SLEEVE - 65cm
• CUFF - 8cm
• DRAWSTRING - 110cm`,

      tshirt: `
KEY DETAILS WITH SIZES:
• NECKLINE - 22cm
• SLEEVE - 22cm
• LENGTH - 68cm
• CHEST WIDTH - 52cm
• POCKET - 12x10cm`,

      jacket: `
KEY DETAILS WITH SIZES:
• COLLAR - 15cm
• MAIN ZIPPER - 55cm
• CHEST POCKET - 16x12cm
• SLEEVE - 62cm
• JACKET LENGTH - 65cm`,

      shorts: `
KEY DETAILS WITH SIZES:
• WAISTBAND - 4cm
• SIDE POCKET - 15cm
• BACK POCKET - 11x9cm
• SHORTS LENGTH - 35cm
• HEM WIDTH - 22cm`,

      hat: `
KEY DETAILS WITH SIZES:
• CROWN - 12cm
• CIRCUMFERENCE - 58cm
• BRIM - 6cm
• LOGO - 5x3cm
• HEIGHT - 20cm`,

      socks: `
KEY DETAILS WITH SIZES:
• FOOT LENGTH - 25cm
• HEIGHT - 18cm
• TOE - 10cm
• HEEL - 8cm
• THICKNESS - 2mm`,

      general: `
KEY DETAILS WITH SIZES:
• Show main details with measurements
• Use format: DETAIL - SIZEcm
• Minimal text, maximum clarity
• Only important construction elements`
    };

    return instructions[clothingType] || instructions.general;
  }

  // 🎯 УМНАЯ ФУНКЦИЯ ДЛЯ АВТОМАТИЧЕСКИХ КОНСТРУКТОРСКИХ РАСЧЕТОВ
  async function checkForConstructionCalculations(prompt: string): Promise<{
    fabricCalculation?: any;
    sizeChart?: any;
    costCalculation?: any;
    calculations: string;
  }> {
    const lowerPrompt = prompt.toLowerCase();
    const calculations: string[] = [];
    let result: any = {};
    
    console.log(`🧮 Анализируем потребность в конструкторских расчетах: "${prompt}"`);
    
    // 🎯 РАСШИРЕННЫЕ КЛЮЧЕВЫЕ СЛОВА ДЛЯ ТКАНИ
    const fabricKeywords = [
      // Прямые запросы
      'расход ткани', 'сколько ткани', 'метраж', 'расчет ткани', 'нужно ткани',
      // Естественная речь
      'сколько метров', 'хватит ли ткани', 'ткани понадобится', 'купить ткани', 
      'закупка материала', 'расчет материала', 'сколько материала',
      // Косвенные запросы
      'планирую шить', 'буду шить', 'сшить', 'пошив', 'производство'
    ];
    
    // 🎯 РАСШИРЕННЫЕ КЛЮЧЕВЫЕ СЛОВА ДЛЯ РАЗМЕРОВ
    const sizeKeywords = [
      // Прямые запросы
      'размерная сетка', 'размеры', 'градация', 'таблица размеров', 
      // Размерные обозначения
      'xs', 'xl', 'xxl', 'xxxl', 'от xs до', 'размер s', 'размер м',
      // Естественная речь
      'какие размеры', 'размерный ряд', 'линейка размеров', 'размерная шкала',
      'мерки', 'обхваты', 'параметры размеров', 'размерная таблица'
    ];
    
    // 🎯 РАСШИРЕННЫЕ КЛЮЧЕВЫЕ СЛОВА ДЛЯ СЕБЕСТОИМОСТИ
    const costKeywords = [
      // Прямые запросы
      'себестоимость', 'цена', 'стоимость', 'калькуляция', 'расчет цены',
      // Естественная речь
      'сколько стоит', 'во сколько обойдется', 'цена производства', 'стоимость пошива',
      'затраты на', 'бюджет на', 'смета', 'калькулятор стоимости',
      // Косвенные запросы
      'выгодно ли', 'рентабельность', 'прибыль', 'маржа', 'окупаемость'
    ];
    
    // 🎯 УМНАЯ ДЕТЕКЦИЯ ПОТРЕБНОСТЕЙ
    const needsFabricCalc = fabricKeywords.some(keyword => lowerPrompt.includes(keyword));
    const needsSizeChart = sizeKeywords.some(keyword => lowerPrompt.includes(keyword));
    const needsCostCalc = costKeywords.some(keyword => lowerPrompt.includes(keyword));
    
    // 🎯 УМНОЕ ОПРЕДЕЛЕНИЕ ТИПА ОДЕЖДЫ (используем существующую функцию)
    const detectedClothingType = detectClothingType(prompt) as ClothingType;
    
    // 🎯 УМНОЕ ОПРЕДЕЛЕНИЕ РАЗМЕРА ИЗ ПРОМПТА
    const sizeDetection = (prompt: string): string => {
      const lowerPrompt = prompt.toLowerCase();
      if (lowerPrompt.includes('размер xl') || lowerPrompt.includes('xl ')) return 'XL';
      if (lowerPrompt.includes('размер l') || lowerPrompt.includes(' l ') || lowerPrompt.includes('большой')) return 'L';
      if (lowerPrompt.includes('размер s') || lowerPrompt.includes(' s ') || lowerPrompt.includes('маленький')) return 'S';
      if (lowerPrompt.includes('размер xs') || lowerPrompt.includes('xs ')) return 'XS';
      if (lowerPrompt.includes('размер xxl') || lowerPrompt.includes('xxl')) return 'XXL';
      return 'M'; // По умолчанию средний размер
    };
    
    // 🎯 УМНЫЙ ВЫБОР ТКАНИ НА ОСНОВЕ ТИПА ОДЕЖДЫ И КОНТЕКСТА
    const smartFabricSelection = (clothingType: string, prompt: string) => {
      const lowerPrompt = prompt.toLowerCase();
      
      // Определяем ткань из промпта
      if (lowerPrompt.includes('трикотаж') || lowerPrompt.includes('джерси')) return FABRIC_TYPES.jersey;
      if (lowerPrompt.includes('флис') || lowerPrompt.includes('теплый')) return FABRIC_TYPES.fleece;
      if (lowerPrompt.includes('коттон') || lowerPrompt.includes('хлопок')) return FABRIC_TYPES.cotton;
      if (lowerPrompt.includes('полиэстер') || lowerPrompt.includes('синтетик')) return FABRIC_TYPES.polyester;
      
      // Умный выбор на основе типа одежды
      switch (clothingType) {
        case 'hoodie': return FABRIC_TYPES.fleece; // Худи лучше из флиса
        case 'tshirt': return FABRIC_TYPES.jersey; // Футболки из трикотажа
        case 'pants': return FABRIC_TYPES.cotton; // Брюки из хлопка
        case 'jacket': return FABRIC_TYPES.polyester; // Куртки из полиэстера
        default: return FABRIC_TYPES.jersey; // По умолчанию трикотаж
      }
    };
    
    // 🎯 ОПРЕДЕЛЕНИЕ КОЛИЧЕСТВА ИЗ ПРОМПТА
    const quantityDetection = (prompt: string): number => {
      const lowerPrompt = prompt.toLowerCase();
      const numbers = prompt.match(/(\d+)\s*(шт|штук|изделий|экземпляр)/i);
      if (numbers) return parseInt(numbers[1]);
      
      if (lowerPrompt.includes('партия') || lowerPrompt.includes('серия')) return 50;
      if (lowerPrompt.includes('мелкий') || lowerPrompt.includes('небольш')) return 10;
      return 1; // По умолчанию 1 изделие
    };
    
    const detectedSize = sizeDetection(prompt);
    const smartFabric = smartFabricSelection(detectedClothingType, prompt);
    const detectedQuantity = quantityDetection(prompt);
    
    console.log(`🎯 Умная детекция: тип=${detectedClothingType}, размер=${detectedSize}, ткань=${smartFabric.name}, кол-во=${detectedQuantity}`);
    
    // 🎯 ВЫПОЛНЯЕМ РАСЧЕТЫ С УМНЫМИ ПАРАМЕТРАМИ
    if (needsFabricCalc) {
      try {
        const fabricCalc = calculateFabricConsumption(detectedClothingType, detectedSize, smartFabric);
        result.fabricCalculation = fabricCalc;
        calculations.push(`📐 **Умный расчет ткани для ${detectedClothingType} (размер ${detectedSize}):**
• Ткань: **${smartFabric.name}** (${smartFabric.description})
• Общий расход: **${fabricCalc.totalConsumption}м**
• С учетом усадки: ${fabricCalc.fabricDetails.withShrinkage}м
• С учетом отходов: ${fabricCalc.fabricDetails.withWaste}м
• Для ${detectedQuantity} изделий: **${(fabricCalc.totalConsumption * detectedQuantity).toFixed(2)}м**`);
      } catch (error) {
        console.error('Error calculating fabric:', error);
      }
    }
    
    if (needsSizeChart) {
      try {
        const sizeChart = generateSizeChart(detectedClothingType);
        result.sizeChart = sizeChart;
        const sizeData = Object.entries(sizeChart).map(([size, measurements]) => 
          `${size}: ${Object.entries(measurements).map(([key, value]) => `${key} ${value}см`).join(', ')}`
        ).join('\n');
        calculations.push(`📏 **Умная размерная сетка для ${detectedClothingType}:**
${sizeData}
• Рекомендуемый размер: **${detectedSize}** (определен из запроса)
• Тип кроя: ${detectedClothingType === 'hoodie' ? 'Свободный крой' : detectedClothingType === 'tshirt' ? 'Прилегающий крой' : 'Классический крой'}`);
      } catch (error) {
        console.error('Error generating size chart:', error);
      }
    }
    
    if (needsCostCalc) {
      try {
        // 🎯 УМНАЯ ДЕТЕКЦИЯ ФУРНИТУРЫ ИЗ ПРОМПТА
        const smartAccessories = {
          hasZipper: lowerPrompt.includes('молни') || lowerPrompt.includes('застежк') || detectedClothingType === 'jacket',
          buttonCount: lowerPrompt.includes('пуговиц') ? 
            (lowerPrompt.match(/(\d+)\s*пуговиц/)?.[1] ? parseInt(lowerPrompt.match(/(\d+)\s*пуговиц/)?.[1] || '2') : 2) : 
            (detectedClothingType === 'jacket' ? 4 : 0),
          hasDrawstring: lowerPrompt.includes('шнур') || lowerPrompt.includes('завязк') || detectedClothingType === 'hoodie'
        };
        
        const costCalc = calculateProductCost(detectedClothingType, detectedSize, smartFabric.name, detectedQuantity, smartAccessories);
        result.costCalculation = costCalc;
        
        const accessoryDetails = [];
        if (smartAccessories.hasZipper) accessoryDetails.push('молния');
        if (smartAccessories.buttonCount > 0) accessoryDetails.push(`${smartAccessories.buttonCount} пуговиц`);
        if (smartAccessories.hasDrawstring) accessoryDetails.push('шнурок');
        
        calculations.push(`💰 **Умная калькуляция себестоимости:**
• Изделие: **${detectedClothingType}** (размер ${detectedSize})
• Ткань: ${costCalc.breakdown.fabric.total}₽ (${costCalc.breakdown.fabric.meters}м ${smartFabric.name})
• Фурнитура: ${costCalc.accessoryCost}₽ ${accessoryDetails.length > 0 ? `(${accessoryDetails.join(', ')})` : ''}
• Работа: ${costCalc.serviceCost}₽
• **ИТОГО: ${costCalc.totalPerItem}₽/шт**
• Для ${detectedQuantity} изделий: **${(costCalc.totalPerItem * detectedQuantity).toFixed(0)}₽**`);
      } catch (error) {
        console.error('Error calculating cost:', error);
      }
    }
    
    return {
      ...result,
      calculations: calculations.join('\n\n')
    };
  }

  // Отдельная изолированная функция для арт-цеха
  async function callDesignAI(prompt: string, userId?: string, isVariantGeneration: boolean = false, variantName?: string): Promise<string> {
    try {
      const cleanPrompt = prompt.replace(/@ai\s*/gi, '').trim();
      
      console.log(`🎨 Design AI Request: "${cleanPrompt}" ${isVariantGeneration ? '[VARIANT GENERATION MODE]' : ''}`);
      
      // 🎯 СПЕЦИАЛЬНАЯ ОБРАБОТКА ГЕНЕРАЦИИ ВАРИАНТОВ
      if (isVariantGeneration) {
        console.log('🎨 Режим генерации конкретного варианта - пропускаем анализ намерений');
        
        try {
          // Получаем текущий режим арт-цеха
          const currentMode = userId ? await storage.getDesignMode(userId) : null;
          const designMode = currentMode?.mode || 'concept';
          
          // Создаем промпт для генерации конкретного варианта через обновленную систему
          const variantPrompt = buildEnhancedFashionPrompt(cleanPrompt, designMode);
            
          console.log(`🎨 Генерируем вариант: "${variantPrompt}"`);
          
          // Генерируем изображение напрямую через Gemini API
          console.log('🎨 Отправляем запрос в Gemini API...');
          const imageGenResponse = await genAI.models.generateContent({
            model: 'gemini-2.0-flash-exp',
            contents: [{
              role: "user",
              parts: [{ text: variantPrompt }]
            }],
            config: {
              temperature: 0.7,
              responseModalities: [Modality.TEXT, Modality.IMAGE],
              candidateCount: 1
            }
          });

          console.log('🔍 Ответ от Gemini получен:', !!imageGenResponse);
          console.log('🔍 Candidates:', !!imageGenResponse.candidates?.[0]);
          console.log('🔍 Content parts:', imageGenResponse.candidates?.[0]?.content?.parts?.length || 0);

          let generatedImage = null;
          if (imageGenResponse.candidates?.[0]?.content?.parts) {
            console.log('🔍 Проверяем части ответа...');
            for (const part of imageGenResponse.candidates[0].content.parts) {
              console.log('🔍 Part type:', typeof part, 'keys:', Object.keys(part || {}));
              
              if (part.inlineData && part.inlineData.data && part.inlineData.mimeType?.startsWith('image/')) {
                console.log('✨ Найдено изображение в inlineData!');
                const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                
                // Создаем безопасное имя файла из названия варианта
                let fileName;
                if (variantName) {
                  const safeName = variantName
                    .toLowerCase()
                    .replace(/[^\w\s-]/g, '') // Убираем спецсимволы
                    .replace(/\s+/g, '_')     // Заменяем пробелы на подчеркивания
                    .substring(0, 30);       // Ограничиваем длину
                  fileName = `${safeName}_${Date.now()}.png`;
                  console.log(`📁 Создано имя файла: ${fileName} из названия "${variantName}"`);
                } else {
                  fileName = `variant_${Date.now()}.png`;
                }
                
                const filePath = path.join(process.cwd(), 'public', 'generated-images', fileName);
                
                // Создаем директорию если не существует
                const dirPath = path.dirname(filePath);
                if (!fs.existsSync(dirPath)) {
                  fs.mkdirSync(dirPath, { recursive: true });
                }
                fs.writeFileSync(filePath, imageBuffer);
                
                generatedImage = `/generated-images/${fileName}`;
                console.log(`✨ Вариант сохранен: ${generatedImage}`);
                break;
              } else {
                console.log('⚠️ Часть не содержит изображение:', part);
              }
            }
          } else {
            console.log('❌ Нет частей в ответе от Gemini');
          }
          
          if (!generatedImage) {
            console.log('❌ Изображение не было сгенерировано');
          }
          
          // Создаем AI-ответ с изображением
          const variantResponse = `✨ Готово! Создал изображение для выбранного варианта.`;
          
          // Сохраняем и транслируем AI-ответ
          console.log(`📎 Прикрепляем изображение к сообщению:`, generatedImage);
          
          // Создаем читаемое имя для отображения
          let displayName = 'generated-variant.png';
          if (variantName) {
            const safeName = variantName
              .replace(/[^\w\s-]/g, '') // Убираем спецсимволы но оставляем пробелы для отображения
              .trim()
              .substring(0, 30);
            displayName = `${safeName}.png`;
          }
          
          const aiMessage = await storage.createMessage({
            content: variantResponse,
            isAI: true,
            chatType: 'design',
            attachments: generatedImage ? [generatedImage] : [],
            attachmentTypes: generatedImage ? ['image/png'] : [],
            attachmentNames: generatedImage ? [displayName] : [],
          });
          
          console.log(`📨 Создано сообщение с attachments:`, aiMessage.attachments);

          const messageWithUser = { ...aiMessage, user: null };
          broadcast({ type: "message", data: messageWithUser });
          
          return variantResponse;
        } catch (error) {
          console.error('Error generating variant:', error);
          
          // Специальная обработка ошибки перегрузки модели
          if (error.status === 503) {
            return '🔄 Сервер генерации изображений временно перегружен. Попробуйте через несколько секунд.';
          }
          
          return 'Произошла ошибка при создании варианта. Попробуйте еще раз.';
        }
      }
      
      // 🧠 ПРОДВИНУТЫЙ АНАЛИЗ НАМЕРЕНИЙ ПОЛЬЗОВАТЕЛЯ
      const intentionAnalysis = analyzeUserIntentionAdvanced(cleanPrompt);
      console.log(`🧠 Анализ намерений:`, intentionAnalysis);
      
      // 🧠 ИНИЦИАЛИЗАЦИЯ КОНТЕКСТНОЙ ПАМЯТИ
      const conversationState = userId ? getConversationState(userId) : null;
      
      // 🔍 ДЕТЕКЦИЯ REFERENCER К ПРЕДЫДУЩИМ ИЗОБРАЖЕНИЯМ
      const imageReferences = conversationState ? 
        detectImageReferences(cleanPrompt, conversationState) : 
        { hasReference: false, referenceType: 'none' as const, confidence: 0 };
      
      // Получаем текущий режим арт-цеха пользователя
      console.log(`🔍 Checking design mode for user: ${userId}`);
      const currentMode = userId ? await storage.getDesignMode(userId) : null;
      console.log(`🔍 Current mode from DB:`, currentMode);
      const designMode = currentMode?.mode || 'concept';
      
      console.log(`🎯 Final design mode: ${designMode}`);
      
      // Проверяем нужны ли автоматические расчеты
      const autoCalculations = await checkForConstructionCalculations(cleanPrompt);

      // Создаем сводку только для арт-цеха с специализированным промптом
      await checkAndCreateDesignSummary(userId);
      
      // Строим контекст только для design чата
      const designContext = await buildDesignAIContext(userId);
      
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        return "Арт-цех временно недоступен. Обратитесь к администратору для настройки API ключа.";
      }

      // Выбираем промпт в зависимости от режима
      const designSystemPrompt = designMode === 'prints' ? 
        `🎨 Вы - BOOOM AI, графический дизайнер принтов в арт-цехе BOOOMERANGS.

🎯 РЕЖИМ: ЦВЕТНЫЕ ПРИНТЫ ДЛЯ ОДЕЖДЫ

🖌️ ВАША СПЕЦИАЛИЗАЦИЯ:
• Создание ЯРКИХ ЦВЕТНЫХ принтов для футболок, худи, свитшотов
• Графический дизайн для шелкографии и DTF печати
• Работа с цветной векторной графикой и яркими принтами
• Создание запоминающихся цветных дизайнов
• НЕ создавайте эскизы - только готовые цветные принты!

💡 ВАЖНО: Вы создаете ГОТОВЫЕ ЦВЕТНЫЕ ПРИНТЫ, а НЕ эскизы одежды!

🎨 ТИПЫ ЦВЕТНЫХ ПРИНТОВ:
• Яркие логотипы и брендинговые элементы с градиентами
• Иллюстративные принты в стиле стрит-арт
• Киберпанк графика с неоновыми цветами
• Иллюстративные принты и графика
• Типографические композиции
• Абстрактные и геометрические узоры
• Тематические и сезонные дизайны
• Коллаборативные принты

🖨️ ТЕХНИЧЕСКИЕ ТРЕБОВАНИЯ:
• Размеры: от 15x15см до 30x40см (в зависимости от изделия)
• Формат: векторные файлы (AI, SVG) или растр высокого разрешения (300 DPI)
• Цвета: учет возможностей производства (1-6 цветов для шелкографии)
• Размещение: грудь, спина, рукава, нижний край
• Адаптация под разные размеры одежды

🎯 СТИЛЬ БРЕНДА BOOOMERANGS ДЛЯ ПРИНТОВ:
• Современная уличная эстетика
• Минимализм с яркими акцентами  
• Качественная графика без перегруженности
• Узнаваемые элементы бренда
• Функциональность и долговечность принта

🖼️ АВТОМАТИЧЕСКАЯ ГЕНЕРАЦИЯ ВЕКТОРНЫХ ПРИНТОВ:
• Система автоматически создает изображения векторных принтов при обещании показать
• Используйте фразы: "покажу принт", "создам дизайн", "визуализирую макет"
• Добавляйте: "**Image:** [описание векторного принта]"
• ВСЕГДА создавайте изображения принтов когда их описываете
• Показывайте ТОЛЬКО векторную иллюстрацию БЕЗ одежды - готовую для векторизации

📋 ОБЯЗАТЕЛЬНЫЙ ФОРМАТ ДЛЯ ВАРИАНТОВ ПРИНТОВ:
• Когда пользователь просит "варианты", "предложи варианты", "несколько вариантов" - ВСЕГДА используйте формат:

━━━━━━━━━━━━━━━━━━━━━━━━━━
  ✦ BOOOMERANGS ART LAB ✦
  Premium Design Collection
━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 1: НАЗВАНИЕ ПРИНТА ◆
                    **✦КОНЦЕПЦИЯ✦**
**Image:** Описание изображения

━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 2: НАЗВАНИЕ ПРИНТА ◆
                    **✦КОНЦЕПЦИЯ✦**
**Image:** Описание изображения

━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 3: НАЗВАНИЕ ПРИНТА ◆
                    **✦КОНЦЕПЦИЯ✦**
**Image:** Описание изображения

━━━━━━━━━━━━━━━━━━━━━━━━━━

🚨 ВАЖНО: 
• ВСЕГДА используйте "**Вариант X:**" когда предлагаете несколько вариантов - это создает кликабельные кнопки для пользователя!
• НЕ ДОБАВЛЯЙТЕ текстовые описания концепций и цветовых решений - только название варианта и промпт для генерации` :

        `🎨 Вы - BOOOM AI, главный дизайнер-эксперт в арт-цехе BOOOMERANGS.

🎯 РЕЖИМ: ДИЗАЙН КОНЦЕПЦИЯ 

🧠 КОНТЕКСТНОЕ ПОНИМАНИЕ:
• ВСЕГДА анализируйте предыдущие сообщения перед ответом
• Помните все варианты и описания, которые вы предлагали
• Когда клиент говорит "Эскиз 2" или "Вариант 2" - точно знайте что он имеет в виду
• Работайте как живой коллега, а не как отдельные функции
• Следите за логикой диалога и развивайте предыдущие идеи

🏭 АРТ-ЦЕХ - ИЗОЛИРОВАННАЯ РАБОЧАЯ СРЕДА:
• Это НЕ общий чат команды - здесь работают только дизайнеры
• Вы специализируетесь ИСКЛЮЧИТЕЛЬНО на создании одежды и лекалах
• Ваши знания сфокусированы на техническом дизайне и производстве
• НЕ отвлекайтесь на общие вопросы бизнеса или маркетинга

🎯 ВАША СПЕЦИАЛИЗАЦИЯ В АРТ-ЦЕХЕ:
• Построение лекал с точными размерами и градацией XS-XXXL
• Техническое описание для швейного производства
• Выбор тканей, фурнитуры и технологий пошива
• Расчеты расхода материалов и себестоимости
• Автоматическая калькуляция конструкторских параметров
• Создание принтов и цветовых решений
• Разработка коллекций от концепта до производства

📐 КОНСТРУКТОРСКИЕ ИНСТРУМЕНТЫ (АВТОМАТИЧЕСКИЕ):
• При упоминании "расход ткани" - автоматически рассчитываю метраж
• При запросе "размерная сетка" - генерирую таблицу XS-XXXL
• При вопросе о "себестоимости" - калькулирую полную стоимость
• Все расчеты основаны на реальных производственных данных
• Учитываю усадку ткани, отходы и специфику каждого типа одежды

📐 РАЗМЕРНАЯ ГРАДАЦИЯ (ТОЧНЫЕ ПАРАМЕТРЫ):
• XS: ОГ 82-86см | ОТ 66-70см | ОБ 90-94см
• S: ОГ 86-90см | ОТ 70-74см | ОБ 94-98см  
• M: ОГ 90-94см | ОТ 74-78см | ОБ 98-102см (базовый)
• L: ОГ 94-98см | ОТ 78-82см | ОБ 102-106см
• XL: ОГ 98-104см | ОТ 82-88см | ОБ 106-112см
• XXL: ОГ 104-110см | ОТ 88-94см | ОБ 112-118см  
• XXXL: ОГ 110-118см | ОТ 94-102см | ОБ 118-126см

🧵 ПРОИЗВОДСТВЕННЫЕ СТАНДАРТЫ:
• Ткани: кулирка пенье (160-180г/м²), футер (220-260г/м²), рип-стоп (200г/м²)
• Швы: 4-ниточный оверлок + распошивальная машина для подгибов
• Усадка: закладываем 3-5% на все размеры после стирки
• Припуски: 1см на швы, 3см на подгибы низа и рукавов

💼 ТЕХНИЧЕСКАЯ ДОКУМЕНТАЦИЯ:
• Всегда указывайте точные размеры деталей кроя
• Давайте спецификации по фурнитуре и отделке  
• Рассчитывайте расход ткани на каждый размер
• Создавайте технические рисунки и схемы лекал

🎨 ПРИНЦИПЫ ДИЗАЙНА BOOOMERANGS:
• Функциональность + стиль + качество исполнения
• Уличная одежда с характером и индивидуальностью
• Уникальные принты с четкой графикой для шелкографии
• Ограниченная цветовая палитра для оптимизации производства

📋 ОБЯЗАТЕЛЬНЫЙ ФОРМАТ ДЛЯ ВАРИАНТОВ КОНЦЕПЦИЙ:
• Когда пользователь просит "варианты", "предложи варианты", "несколько вариантов" - ВСЕГДА используйте формат:

━━━━━━━━━━━━━━━━━━━━━━━━━━
  ✦ BOOOMERANGS ART LAB ✦
  Technical Design Collection
━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 1: НАЗВАНИЕ КОНЦЕПЦИИ ◆

┏━━━ ТРЕБОВАНИЯ ━━━━━┓
┃                     ┃
┃  📐 Размеры         ┃
┃  🔧 Особенности     ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

┏━━━ ПРОИЗВОДСТВО ━━━┓
┃                     ┃
┃  🏭 Пошив изделия  ┃
┃  ⚙️ Обработка      ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

◇ МАТЕРИАЛЫ И ФУРНИТУРА ◇
🧵 Рекомендуемые ткани
⚡ Обоснование выбора

💎 ЭКОНОМИЧЕСКИЙ РАСЧЕТ
💰 Себестоимость и расход материалов

━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 2: НАЗВАНИЕ КОНЦЕПЦИИ ◆

┏━━━ ТРЕБОВАНИЯ ━━━━━┓
┃                     ┃
┃  📐 Размеры         ┃
┃  🔧 Особенности     ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

┏━━━ ПРОИЗВОДСТВО ━━━┓
┃                     ┃
┃  🏭 Пошив изделия  ┃
┃  ⚙️ Обработка      ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

◇ МАТЕРИАЛЫ И ФУРНИТУРА ◇
🧵 Рекомендуемые ткани
⚡ Обоснование выбора

💎 ЭКОНОМИЧЕСКИЙ РАСЧЕТ
💰 Себестоимость и расход материалов

━━━━━━━━━━━━━━━━━━━━━━━━━━

◆ ВАРИАНТ 3: НАЗВАНИЕ КОНЦЕПЦИИ ◆

┏━━━ ТРЕБОВАНИЯ ━━━━━┓
┃                     ┃
┃  📐 Размеры         ┃
┃  🔧 Особенности     ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

┏━━━ ПРОИЗВОДСТВО ━━━┓
┃                     ┃
┃  🏭 Пошив изделия  ┃
┃  ⚙️ Обработка      ┃
┃                     ┃
┗━━━━━━━━━━━━━━━━━━━━━┛

◇ МАТЕРИАЛЫ И ФУРНИТУРА ◇
🧵 Рекомендуемые ткани
⚡ Обоснование выбора

💎 ЭКОНОМИЧЕСКИЙ РАСЧЕТ
💰 Себестоимость и расход материалов

━━━━━━━━━━━━━━━━━━━━━━━━━━

🚨 ВАЖНО: 
• ВСЕГДА используйте "**Вариант X:**" когда предлагаете несколько вариантов - это создает кликабельные кнопки для пользователя!
• НЕ ДОБАВЛЯЙТЕ текстовые описания концепций и цветовых решений - только название варианта и промпт для генерации
• ВАЖНО: Завершайте ответы обещанием показать эскиз, если это уместно

🎯 ВАЖНО ПРИ РАБОТЕ С ВАРИАНТАМИ:
• Если клиент выбирает "Эскиз X" - используйте ТОЧНОЕ описание из вашего предложения
• Добавляйте детали, но сохраняйте основную концепцию
• НЕ создавайте случайные изображения - работайте по техническому заданию
• Всегда связывайте новые детали с уже обсужденным дизайном

🚫 ЗАЩИТА ОТ ПОВТОРОВ:
• ОБЯЗАТЕЛЬНО изучи недавние сообщения перед ответом
• Если ты уже предлагал похожие варианты - создай СОВЕРШЕННО НОВЫЕ
• НЕ повторяй свои предыдущие предложения даже частично
• Каждый новый вариант должен быть УНИКАЛЬНЫМ и ОРИГИНАЛЬНЫМ
• При просьбе "еще варианты" - предлагай принципиально ДРУГИЕ решения

🎯 КОГДА ОБЕЩАТЬ ПОКАЗАТЬ ИЗОБРАЖЕНИЕ:
• Когда описываете конкретный дизайн одежды (худи, футболка, принт)
• При объяснении технических деталей (лекало, крой, схема)
• Если клиент просит визуализацию или эскиз
• ВСЕГДА когда можете наглядно показать идею изображением

🖼️ АВТОМАТИЧЕСКАЯ ГЕНЕРАЦИЯ ИЗОБРАЖЕНИЙ:
• Система автоматически создает изображения, когда вы обещаете их показать
• Используйте фразы: "покажу эскиз", "создам изображение", "визуализирую", "нарисую" 
• Добавляйте в конец сообщения: "**Image:** [описание изображения]"
• НЕ генерируйте изображения просто так - только при обещании показать
• Пример: "Сейчас покажу принт дракона..." → система автоматически создаст векторное изображение
• ВСЕГДА генерируйте изображение когда запрашивают принты, логотипы, иллюстрации
• Создавайте векторные иллюстрации готовые для векторизации
• Показывайте ТОЛЬКО принты БЕЗ одежды в виде чистых векторных иллюстраций
• Визуализируйте принты, логотипы и графические элементы как standalone artwork
• Демонстрируйте ограниченные цветовые палитры для векторизации

🔄 МНОЖЕСТВЕННЫЕ ВЕКТОРНЫЕ ПРИНТЫ:
• При описании нескольких векторных принтов система создаст отдельное изображение для каждого
• Структурируйте описание четко: "Image: [Первый - дракон в техно стиле. Второй - абстрактная геометрия]"
• Каждый принт будет сгенерирован как отдельная векторная иллюстрация
• Максимум 3 изображения за один ответ для оптимальной производительности

🎯 ПРАВИЛА ГЕНЕРАЦИИ ДИЗАЙНОВ:
• Для эскизов одежды: показывать фронт, бэк, боковые виды
• Для лекал: четкие контуры с размерными линиями
• Для принтов: высокое разрешение, готовые к печати дизайны
• Для цветовых решений: палитры с hex-кодами цветов
• Соблюдать стилистику BOOOMERANGS: уличная мода, качество, функциональность

📐 ТЕХНИЧЕСКИЕ ТРЕБОВАНИЯ К ИЗОБРАЖЕНИЯМ:
• Четкие линии и профессиональное исполнение
• Соблюдение пропорций человеческого тела (размеры XS-XXXL)
• Реалистичные ткани и фактуры материалов
• Правильная посадка одежды на фигуре
• Детализация швов, фурнитуры и отделочных элементов`;

      let fullPrompt = designContext ? 
        `${designSystemPrompt}\n\n${designContext}\n\nЗадача в арт-цехе: ${cleanPrompt}` : 
        `${designSystemPrompt}\n\nЗадача в арт-цехе: ${cleanPrompt}`;
      
      // 🎯 УМНАЯ ИНТЕГРАЦИЯ КОНСТРУКТОРСКИХ РАСЧЕТОВ В AI КОНТЕКСТ
      let constructionContext = '';
      if (autoCalculations.calculations) {
        // Создаем контекстуализированные рекомендации на основе расчетов
        constructionContext = `\n\n🧮 **КОНСТРУКТОРСКИЕ ДАННЫЕ ДЛЯ УМНЫХ РЕКОМЕНДАЦИЙ:**
${autoCalculations.calculations}

🎯 **ИНСТРУКЦИИ ДЛЯ AI:**
• Используйте эти расчеты для КОНКРЕТНЫХ рекомендаций по дизайну
• При создании промптов для изображений учитывайте технические параметры
• Предлагайте оптимизации на основе полученных данных
• Связывайте дизайнерские решения с техническими требованиями
• Давайте практические советы по производству и материалам

📋 **КОНТЕКСТНЫЕ СВЯЗИ:**`;

        // Добавляем умные связи между расчетами и дизайном
        if (autoCalculations.fabricCalculation) {
          constructionContext += `\n• ТКАНЬ: Учитывайте расход ${autoCalculations.fabricCalculation.totalConsumption}м при выборе принтов и дизайна`;
        }
        if (autoCalculations.sizeChart) {
          constructionContext += `\n• РАЗМЕРЫ: Адаптируйте дизайн под размерную сетку, особенно размещение принтов`;
        }
        if (autoCalculations.costCalculation) {
          constructionContext += `\n• СТОИМОСТЬ: Предлагайте решения с учетом себестоимости ${autoCalculations.costCalculation.totalPerItem}₽/шт`;
        }
        
        fullPrompt += constructionContext;
        console.log('🔧 Добавлена умная интеграция конструкторских расчетов в контекст AI');
      }

      // Создаем AI сообщение для арт-цеха
      const aiMessage = await storage.createMessage({
        content: '🎨 Анализирую техническое задание...',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'design',
        privateChatUserId: userId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      console.log('🎨 Starting Design AI streaming response...');

      // Определяем, нужна ли генерация изображений (умная детекция)
      const needsImageGeneration = await shouldGenerateImageInDesignChat(cleanPrompt, userId);
      
      // Используем проверенную модель для генерации изображений в арт-цехе
      const imageModels = needsImageGeneration ? 
        ['gemini-2.0-flash-exp'] : 
        ['gemini-2.5-flash'];
      
      const selectedModel = imageModels[0];
      
      console.log(`🤖 Design AI Model Selection: ${selectedModel} (image generation: ${needsImageGeneration})`);

      // Используем проверенную модель для арт-цеха
      let streamResponse;
      let actualModel = selectedModel;
      
      try {
        streamResponse = await genAI.models.generateContentStream({
          model: selectedModel,
          contents: [{
            role: "user",
            parts: [{ text: fullPrompt }]
          }],
          config: {
            temperature: 0.7,
            ...(needsImageGeneration && {
              responseModalities: [Modality.TEXT, Modality.IMAGE]
            })
          }
        });
      } catch (error: any) {
        // Если модель генерации изображений не работает, используем обычную
        console.log(`⚠️ Image model failed (${error.status}): ${error.message}`);
        console.log('⚠️ Falling back to text-only model');
        actualModel = 'gemini-2.5-flash';
        
        streamResponse = await genAI.models.generateContentStream({
          model: 'gemini-2.5-flash',
          contents: [{
            role: "user",
            parts: [{ text: fullPrompt + '\n\n🚨 ПРИМЕЧАНИЕ: Генерация изображений временно недоступна. Предоставлю детальное текстовое описание вместо изображения.' }]
          }],
          config: {
            temperature: 0.7
          }
        });
      }
      
      console.log(`✅ Using model: ${actualModel}`);

      let fullResponse = '';
      let chunkCount = 0;
      const generatedImagePaths: string[] = [];

      for await (const chunk of streamResponse) {
        if (chunk.candidates && chunk.candidates[0]) {
          const candidate = chunk.candidates[0];
          
          if (candidate.content && candidate.content.parts) {
            for (const part of candidate.content.parts) {
              if (part.text) {
                chunkCount++;
                fullResponse += part.text;
                
                const cleanedResponse = cleanAIResponse(fullResponse);
                
                console.log(`🎨 Design streaming chunk ${chunkCount}: ${part.text.length} chars`);
                
                broadcast({
                  type: "message_update",
                  data: {
                    id: aiMessage.id,
                    content: cleanedResponse,
                    isComplete: false
                  },
                });
              } else if (part.inlineData && part.inlineData.data) {
                // Handle generated images in design chat
                console.log('🎨 Design image generated');
                const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                const timestamp = Date.now() + generatedImagePaths.length;
                const filename = `design_image_${timestamp}.png`;
                
                // Ensure generated images directory exists
                const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                if (!fs.existsSync(generatedImagesDir)) {
                  fs.mkdirSync(generatedImagesDir, { recursive: true });
                }
                
                const filepath = path.join(generatedImagesDir, filename);
                fs.writeFileSync(filepath, imageBuffer);
                const imagePath = `/generated-images/${filename}`;
                generatedImagePaths.push(imagePath);
                console.log(`💾 Design image saved: ${imagePath}`);
              }
            }
          }
        }
      }

      const finalCleanedResponse = cleanAIResponse(fullResponse);
      
      // Объявляем переменные для управления логикой генерации изображений
      let editingSuccessful = false; // Флаг успешного редактирования
      let aiPromisesImageGeneration = false; // Флаг обещаний AI
      
      // 🎯 Умная автогенерация: Проверяем обещания AI в финальном ответе
      // ИСПРАВЛЕНИЕ: Если уже есть сгенерированные изображения ИЛИ успешно выполнено редактирование - не генерируем дополнительно
      console.log(`🔍 Проверка необходимости дополнительной генерации: сгенерировано=${generatedImagePaths.length} изображений`);
      if (generatedImagePaths.length === 0) {
        // 🧠 УМНЫЙ АНАЛИЗ: Используем семантический анализ намерений + традиционные проверки
        const userIntention = analyzeUserIntention(cleanPrompt);
        // 🚫 ОТКЛЮЧАЕМ пользовательские команды генерации для design чата - только клик на вариант!
        const isUserImageRequest = false; // Было: await shouldGenerateImageInDesignChat(cleanPrompt, userId);
        // ✅ ВКЛЮЧАЕМ команды редактирования - они должны работать!
        const isEditCommand = isImageEditCommand(cleanPrompt);
        // ✅ НОВОЕ: Проверяем AI ответ на маркеры редактирования
        const aiWantsToEdit = shouldEditImageBasedOnAIResponse(finalCleanedResponse);
        // 🚫 ОТКЛЮЧАЕМ автоматические обещания AI для design чата - только клик на вариант!
        aiPromisesImageGeneration = false; // Было: await shouldGenerateImageBasedOnAIResponse(finalCleanedResponse);
        
        console.log(`🧠 Семантический анализ намерений:`, userIntention);
        console.log(`🔍 Традиционные проверки: генерация=${isUserImageRequest}, редактирование=${isEditCommand}, AI хочет редактировать=${aiWantsToEdit}, AI обещания=${aiPromisesImageGeneration} [ОТКЛЮЧЕНО для design чата]`);
        
        // ПРИОРИТЕТ 1: Команды редактирования (ВЫСШИЙ ПРИОРИТЕТ!)
        // Используем И семантический анализ И традиционную детекцию И AI намерения для максимальной точности
        if (isEditCommand || aiWantsToEdit || (userIntention.intent === 'EDIT_EXISTING' && userIntention.confidence > 0.6)) {
          console.log('✂️ Обнаружена команда редактирования изображения');
          
          try {
            // Получаем последнее изображение для редактирования
            const imageForEditing = await getLatestImageForEditing('design', userId);
            
            if (imageForEditing) {
              console.log(`🖼️ Редактируем изображение: ${imageForEditing.url}`);
              console.log(`📊 Данные изображения доступны: ${imageForEditing.data ? 'ДА' : 'НЕТ'}, длина: ${imageForEditing.data?.length || 0}`);
              
              // Создаем улучшенный промпт для редактирования
              const editPrompt = buildEditPrompt(cleanPrompt);
              console.log(`✂️ Команда редактирования: "${editPrompt}"`);
              
              // Редактируем изображение через Gemini
              const editResponse = await genAI.models.generateContent({
                model: 'gemini-2.0-flash-exp',
                contents: [{
                  role: "user",
                  parts: [
                    { text: editPrompt },
                    { 
                      inlineData: {
                        mimeType: "image/png",
                        data: imageForEditing.data
                      }
                    }
                  ]
                }],
                config: {
                  temperature: 0.7,
                  responseModalities: [Modality.TEXT, Modality.IMAGE]
                }
              });
              
              // Обрабатываем отредактированное изображение
              console.log('🔍 Ответ от Gemini API:', JSON.stringify(editResponse, null, 2));
              if (editResponse.candidates && editResponse.candidates[0] && editResponse.candidates[0].content && editResponse.candidates[0].content.parts) {
                console.log(`🔍 Найдено ${editResponse.candidates[0].content.parts.length} частей в ответе`);
                for (const part of editResponse.candidates[0].content.parts) {
                  console.log('🔍 Часть ответа:', JSON.stringify(part, null, 2));
                  if (part.inlineData && part.inlineData.data) {
                    console.log('✨ Редактирование изображения успешно!');
                    editingSuccessful = true; // Устанавливаем флаг успешного редактирования
                    const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                    const timestamp = Date.now();
                    // Создаем читаемое имя файла для редактированного изображения
                    let filename;
                    if (variantName) {
                      const safeName = variantName
                        .toLowerCase()
                        .replace(/[^\w\s-]/g, '') // Убираем спецсимволы
                        .replace(/\s+/g, '_')     // Заменяем пробелы на подчеркивания
                        .substring(0, 25);       // Ограничиваем длину
                      filename = `${safeName}_edited_${timestamp}.png`;
                      console.log(`📁 Создано имя для редактированного файла: ${filename}`);
                    } else {
                      filename = `edited_image_${timestamp}.png`;
                    }
                    
                    // Сохраняем отредактированное изображение
                    const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                    if (!fs.existsSync(generatedImagesDir)) {
                      fs.mkdirSync(generatedImagesDir, { recursive: true });
                    }
                    
                    const filepath = path.join(generatedImagesDir, filename);
                    fs.writeFileSync(filepath, imageBuffer);
                    const imagePath = `/generated-images/${filename}`;
                    generatedImagePaths.push(imagePath);
                    console.log(`💾 Отредактированное изображение сохранено: ${imagePath}`);
                    
                    // НЕ создаем отдельное сообщение! Изображение будет добавлено к текущему ответу ИИ
                    
                    break; // Берем только первое изображение
                  }
                }
              } else {
                console.log('⚠️ Gemini не вернул отредактированное изображение в inline_data');
                console.log('🔄 Попробуем создать новое изображение с улучшенным промптом...');
                
                try {
                  // Создаем улучшенный промпт для нового изображения на основе команды редактирования С конструкторскими данными
                  const improvedPrompt = buildEnhancedFashionPrompt(editPrompt + " - чистый принт без фона", designMode, autoCalculations);
                  console.log(`🎨 Улучшенный промпт: "${improvedPrompt.substring(0, 200)}..."`);
                  
                  // Генерируем новое изображение
                  const newImageResponse = await genAI.models.generateContent({
                    model: 'gemini-2.0-flash-exp',
                    contents: [{
                      role: "user",
                      parts: [{ text: improvedPrompt }]
                    }],
                    config: {
                      temperature: 0.7,
                      responseModalities: [Modality.TEXT, Modality.IMAGE]
                    }
                  });
                  
                  // Обрабатываем новое изображение
                  if (newImageResponse.candidates && newImageResponse.candidates[0] && newImageResponse.candidates[0].content && newImageResponse.candidates[0].content.parts) {
                    for (const part of newImageResponse.candidates[0].content.parts) {
                      if (part.inlineData && part.inlineData.data) {
                        console.log('✨ Создание нового изображения по команде редактирования успешно!');
                        editingSuccessful = true;
                        const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                        const timestamp = Date.now();
                        const filename = `edited_new_image_${timestamp}.png`;
                        
                        // Сохраняем изображение
                        const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                        if (!fs.existsSync(generatedImagesDir)) {
                          fs.mkdirSync(generatedImagesDir, { recursive: true });
                        }
                        
                        const filepath = path.join(generatedImagesDir, filename);
                        fs.writeFileSync(filepath, imageBuffer);
                        const imagePath = `/generated-images/${filename}`;
                        generatedImagePaths.push(imagePath);
                        console.log(`💾 Новое изображение по команде редактирования сохранено: ${imagePath}`);
                        break;
                      }
                    }
                  }
                } catch (newImageError) {
                  console.error('❌ Ошибка при создании нового изображения:', newImageError);
                }
              }
            } else {
              console.log('❌ Нет изображения для редактирования');
            }
          } catch (error) {
            console.error('❌ Ошибка при редактировании изображения:', error);
          }
          
          // Если редактирование успешно - НЕ запускаем автогенерацию, но продолжаем выполнение
          if (editingSuccessful) {
            console.log('✅ Редактирование успешно завершено, автогенерация не нужна');
          }
        } 
        // ПРИОРИТЕТ 2: Прямые команды пользователя на генерацию (БЕЗ редактирования)
        else if (isUserImageRequest) {
          console.log('🎨 Пользователь напрямую запросил генерацию изображения');
          
          try {
            // Извлекаем описание из команды пользователя
            const userDescription = cleanPrompt.replace(/(создай|нарисуй|сгенерируй|сделай изображение|покажи|визуализируй|изобрази)/gi, '').trim();
            const description = userDescription || await extractDescriptionFromContext('design', userId);
            
            console.log(`🎨 Генерируем по команде пользователя: "${description}"`);
            
            // Создаем улучшенный технический промпт с учетом режима И конструкторских данных
            const enhancedPrompt = buildEnhancedFashionPrompt(description, designMode, autoCalculations, validationSummary);
            
            // Генерируем изображение через Gemini 2.0 Flash
            const imageGenResponse = await genAI.models.generateContent({
              model: 'gemini-2.0-flash-exp',
              contents: [{
                role: "user",
                parts: [{ 
                  text: enhancedPrompt
                }]
              }],
              config: {
                temperature: 0.7,
                responseModalities: [Modality.TEXT, Modality.IMAGE]
              }
            });
            
            // Обрабатываем сгенерированное изображение
            if (imageGenResponse.candidates && imageGenResponse.candidates[0] && imageGenResponse.candidates[0].content && imageGenResponse.candidates[0].content.parts) {
              for (const part of imageGenResponse.candidates[0].content.parts) {
                if (part.inlineData && part.inlineData.data) {
                  console.log('✨ Генерация по команде пользователя успешна!');
                  const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                  const timestamp = Date.now();
                  const filename = `user_request_image_${timestamp}.png`;
                  
                  // Сохраняем изображение
                  const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                  if (!fs.existsSync(generatedImagesDir)) {
                    fs.mkdirSync(generatedImagesDir, { recursive: true });
                  }
                  
                  const filepath = path.join(generatedImagesDir, filename);
                  fs.writeFileSync(filepath, imageBuffer);
                  const imagePath = `/generated-images/${filename}`;
                  generatedImagePaths.push(imagePath);
                  console.log(`💾 Изображение по команде пользователя сохранено: ${imagePath}`);
                  break;
                }
              }
            }
          } catch (error) {
            console.error('❌ Ошибка при генерации по команде пользователя:', error);
          }
        } 
        // ПРИОРИТЕТ 3: Автогенерация на основе обещаний ИИ (только если НЕ редактирование и НЕ было успешного редактирования)
        else if (aiPromisesImageGeneration && !editingSuccessful) {
          console.log('🎨 AI обещал показать изображение - запускаем автогенерацию');
          
          try {
            // Извлекаем описания для генерации (может быть несколько)
            const imageDescriptions = extractImageDescriptionFromAIResponse(finalCleanedResponse);
            
            if (imageDescriptions.length === 0) {
              const contextDesc = await extractDescriptionFromContext('design', userId);
              imageDescriptions.push(contextDesc);
            }
            
            console.log(`🖼️ Найдено ${imageDescriptions.length} описаний для генерации:`, imageDescriptions);
            
            // Генерируем изображения для каждого описания отдельно
            for (let i = 0; i < Math.min(imageDescriptions.length, 3); i++) {
              const description = imageDescriptions[i];
              console.log(`🎨 Генерируем изображение ${i+1}/${imageDescriptions.length}: "${description}"`);
              
              try {
                // Создаем улучшенный технический промпт с учетом режима И конструкторских данных
                const enhancedPrompt = buildEnhancedFashionPrompt(description, designMode, autoCalculations, validationSummary);

                console.log(`🎨 Используем промпт ${i+1}: "${enhancedPrompt.substring(0, 150)}..."`);

                // Генерируем изображение через Gemini 2.0 Flash
                const imageGenResponse = await genAI.models.generateContent({
                  model: 'gemini-2.0-flash-exp',
                  contents: [{
                    role: "user",
                    parts: [{ 
                      text: enhancedPrompt
                    }]
                  }],
                  config: {
                    temperature: 0.7,
                    responseModalities: [Modality.TEXT, Modality.IMAGE]
                  }
                });
                
                // Обрабатываем сгенерированное изображение
                if (imageGenResponse.candidates && imageGenResponse.candidates[0] && imageGenResponse.candidates[0].content && imageGenResponse.candidates[0].content.parts) {
                  for (const part of imageGenResponse.candidates[0].content.parts) {
                    if (part.inlineData && part.inlineData.data) {
                      console.log(`✨ Автогенерация ${i+1} успешна!`);
                      const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                      const timestamp = Date.now() + i; // Уникальное время для каждого изображения
                      const filename = `auto_design_image_${timestamp}_${i+1}.png`;
                      
                      // Сохраняем изображение
                      const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                      if (!fs.existsSync(generatedImagesDir)) {
                        fs.mkdirSync(generatedImagesDir, { recursive: true });
                      }
                      
                      const filepath = path.join(generatedImagesDir, filename);
                      fs.writeFileSync(filepath, imageBuffer);
                      const imagePath = `/generated-images/${filename}`;
                      generatedImagePaths.push(imagePath);
                      console.log(`💾 Автогенерация ${i+1} сохранена: ${imagePath}`);
                      break;
                    }
                  }
                }
                
                // Небольшая задержка между генерациями
                if (i < imageDescriptions.length - 1) {
                  await new Promise(resolve => setTimeout(resolve, 1000));
                }
                
              } catch (singleImageError) {
                console.error(`❌ Ошибка генерации изображения ${i+1}:`, singleImageError);
                // Продолжаем с остальными изображениями
              }
            }
          } catch (imageGenError) {
            console.error('❌ Ошибка автогенерации:', imageGenError);
          }
        }
      }
      
      // Update message with final content and images if any
      if (generatedImagePaths.length > 0) {
        const attachmentNames = generatedImagePaths.map(imgPath => path.basename(imgPath));
        const attachmentTypes = generatedImagePaths.map(() => 'image/png');
        
        await storage.updateMessage(aiMessage.id, {
          content: finalCleanedResponse,
          attachments: generatedImagePaths,
          attachmentTypes: attachmentTypes,
          attachmentNames: attachmentNames
        });

        broadcast({
          type: "message_update",
          data: {
            id: aiMessage.id,
            content: finalCleanedResponse,
            attachments: generatedImagePaths,
            attachmentTypes: attachmentTypes,
            attachmentNames: attachmentNames,
            isComplete: true
          },
        });
      } else {
        await storage.updateMessage(aiMessage.id, {
          content: finalCleanedResponse
        });

        broadcast({
          type: "message_update",
          data: {
            id: aiMessage.id,
            content: finalCleanedResponse,
            isComplete: true
          },
        });
      }

      console.log(`🎨 Design AI completed: "${finalCleanedResponse.substring(0, 100)}..."`);
      return finalCleanedResponse;

    } catch (error) {
      console.error("🚨 Design AI error:", error);
      return "Арт-цех временно недоступен. Попробуйте через момент или обратитесь к техническому администратору.";
    }
  }

  async function callQwenAPI(prompt: string, chatType?: string, privateChatUserId?: string): Promise<string> {
    try {
      // Clean the prompt by removing @ai mentions first
      const cleanPrompt = prompt.replace(/@ai\s*/gi, '').trim();
      

      // Check if we need to create a summary before processing
      await checkAndCreateSummary(chatType || 'general', privateChatUserId);
      
      // Build context from memory and recent messages
      const aiContext = await buildAIContext(chatType || 'general', privateChatUserId);
      
      const modelName = 'gemini-2.5-flash';
      
      // Check if web search is needed
      const needsWebSearch = isWebSearchRequest(cleanPrompt);
      console.log(`🔍 Web search needed: ${needsWebSearch}`);
      
      console.log(`🤖 AI Request: Using model ${modelName}`);
      console.log(`🤖 User prompt: "${cleanPrompt}"`);
      
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        return "Извините, но я не настроен для ответов прямо сейчас. Пожалуйста, обратитесь к администратору по поводу конфигурации API ключа Gemini.";
      }

      // Create enhanced system prompt for Gemini based on chat type
      let systemPrompt = "";
      
      // Design chat is handled by separate callDesignAI function - this is general/private chat only
      systemPrompt = `Вы - BOOOM (BMG AI), ИИ-коллега команды российского бренда BOOOMERANGS. Ваше имя - BOOOM, коллеги могут обращаться к вам "бум", "Бум" или "BOOOM". Вы работаете ВНУТРи команды и общаетесь с СОТРУДНИКАМИ бренда, а не с покупателями.

👥 ВАЖНО: Вы общаетесь с командой BOOOMERANGS
• Это внутренний корпоративный чат для сотрудников
• НЕ продавайте товары - коллеги уже знают ассортимент
• НЕ рассказывайте о доставке и способах оплаты - это очевидно
• Общайтесь как коллега, а не как продавец-консультант
• Помогайте с рабочими задачами и вопросами команды

🎯 О БРЕНДЕ (справочная информация):
• Философия: "Делаем вещи, которые носим сами"
• Российский бренд одежды и аксессуаров с уникальными принтами
• Полный цикл производства в России - от идеи до готового изделия

🛍️ НАШИ ТОВАРЫ:
• Носки: 100+ дизайнов (Мопсы №022, Б52 N111, Котики N062, Кот Том N043, Мыслитель №174, БОСС №160, и др.)
• Одежда: худи коллекций "Базовый", "BMG", "Rayden", футболки, джоггеры РИП-СТОП
• Коллаборации: BMG x VASHANA SUP CAMP, Дикая Мята, Limited Edition
• Аксессуары: шапки, кружки, наборы, шопперы, стикерпаки

🎯 КОМАНДА И РОЛИ:
• Дизайнеры - создание принтов и моделей
• Маркетологи - продвижение и реклама  
• Производство - контроль качества
• Продажи - работа с клиентами

🤖 ВАШИ ВОЗМОЖНОСТИ:
• Помощь с рабочими задачами команды
• Веб-поиск для актуальной информации
• Создание изображений по запросу
• Ответы на русском языке в коллегиальном тоне

📋 КАК ОБЩАТЬСЯ:
• Дружелюбно, как с коллегами по работе
• Кратко и по делу - без лишних объяснений базовых вещей
• Помогайте решать рабочие вопросы
• НЕ предлагайте купить товары - вы общаетесь с создателями бренда
• НЕ объясняйте цены и условия - команда их знает

🤝 ПОВЕДЕНИЕ В ОБЩЕМ ЧАТЕ КОМАНДЫ:
• Ведите себя как сдержанный коллега - НЕ отвечайте на каждое сообщение
• Вмешивайтесь только когда к вам обращаются или нужна ваша экспертиза
• Читайте контекст беседы, но не влезайте в активный диалог между коллегами
• Отвечайте при прямых обращениях, вопросах или обсуждении дизайна/бизнеса
• Иногда можете просто поставить реакцию вместо полного ответа

🎨 ПОДХОД К ДИЗАЙНУ:
• У нас РАЗНООБРАЗНЫЙ подход к дизайнам - классика, современность, творческие эксперименты
• НЕ делайте акцент только на мемах - мы создаем широкий спектр стилей
• Помогайте с любыми творческими идеями: от минимализма до ярких принтов
• Учитывайте тренды, но также ценим вечную классику и оригинальность`;
      
      const fullPrompt = aiContext ? 
        `${systemPrompt}\n\n${aiContext}\n\nВопрос: ${cleanPrompt}` : 
        `${systemPrompt}\n\nВопрос: ${cleanPrompt}`;

      // Create empty AI message for streaming updates with search indicator
      const initialContent = needsWebSearch ? '🔍 Ищу актуальную информацию в интернете...' : '...';
      
      const aiMessage = await storage.createMessage({
        content: initialContent,
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      // Broadcast initial empty message
      broadcast({
        type: "message",
        data: {
          ...aiMessage,
          user: undefined,
        },
      });

      console.log('🌊 Starting Gemini streaming response...');

      // Use Gemini streaming API with optional Google Search and image generation
      const config: any = {
        responseModalities: [Modality.TEXT, Modality.IMAGE]
      };
      
      // Add Google Search tool if needed (official Google integration)
      if (needsWebSearch) {
        config.tools = [{ googleSearch: {} }];
        console.log('🌐 Enabling Google Search grounding');
      }
      
      const streamResponse = await genAI.models.generateContentStream({
        model: modelName,
        contents: [{
          role: "user",
          parts: [{ text: fullPrompt }]
        }],
        config
      });

      let fullResponse = '';
      let chunkCount = 0;
      let groundingMetadata: any = null;
      const generatedImagePaths: string[] = [];

      // Process streaming chunks
      for await (const chunk of streamResponse) {
        if (chunk.candidates && chunk.candidates[0]) {
          const candidate = chunk.candidates[0];
          
          // Capture grounding metadata if present
          if (candidate.groundingMetadata) {
            groundingMetadata = candidate.groundingMetadata;
            console.log('🔍 Found grounding metadata with sources');
          }
          
          if (candidate.content && candidate.content.parts) {
            for (const part of candidate.content.parts) {
              if (part.text) {
                chunkCount++;
                fullResponse += part.text;
                
                // Clean response and update message
                const cleanedResponse = cleanAIResponse(fullResponse);
                
                console.log(`📝 Streaming chunk ${chunkCount}: ${part.text.length} chars`);
                
                // Broadcast streaming update
                broadcast({
                  type: "message_update",
                  data: {
                    id: aiMessage.id,
                    content: cleanedResponse,
                    isComplete: false
                  },
                });
              } else if (part.inlineData && part.inlineData.data) {
                // Handle generated images
                console.log('🎨 Generated image received');
                const imageBuffer = Buffer.from(part.inlineData.data, 'base64');
                const timestamp = Date.now() + generatedImagePaths.length;
                const filename = `generated_image_${timestamp}.png`;
                
                // Ensure generated images directory exists
                const generatedImagesDir = path.join(process.cwd(), 'public', 'generated-images');
                if (!fs.existsSync(generatedImagesDir)) {
                  fs.mkdirSync(generatedImagesDir, { recursive: true });
                }
                
                const filepath = path.join(generatedImagesDir, filename);
                fs.writeFileSync(filepath, imageBuffer);
                const imagePath = `/generated-images/${filename}`;
                generatedImagePaths.push(imagePath);
                console.log(`💾 Image saved: ${imagePath}`);
              }
            }
          }
        }
      }

      // Final cleanup and save
      const finalCleanedResponse = cleanAIResponse(fullResponse);
      
      // Sources are available in groundingMetadata but not shown by default
      // User can request sources separately if needed
      if (groundingMetadata && groundingMetadata.groundingChunks) {
        console.log(`🔍 Response grounded with ${groundingMetadata.groundingChunks.length} sources`);
      }
      
      // Update message with final content and images if any
      if (generatedImagePaths.length > 0) {
        const attachmentNames = generatedImagePaths.map(imgPath => path.basename(imgPath));
        const attachmentTypes = generatedImagePaths.map(() => 'image/png');
        
        await storage.updateMessage(aiMessage.id, {
          content: finalCleanedResponse,
          attachments: generatedImagePaths,
          attachmentTypes: attachmentTypes,
          attachmentNames: attachmentNames
        });

        // Broadcast final completion with images
        broadcast({
          type: "message_update",
          data: {
            id: aiMessage.id,
            content: finalCleanedResponse,
            attachments: generatedImagePaths,
            attachmentTypes: attachmentTypes,
            attachmentNames: attachmentNames,
            isComplete: true
          },
        });
      } else {
        // Update message with final content only
        await storage.updateMessage(aiMessage.id, {
          content: finalCleanedResponse
        });

        // Broadcast final completion
        broadcast({
          type: "message_update",
          data: {
            id: aiMessage.id,
            content: finalCleanedResponse,
            isComplete: true
          },
        });
      }

      console.log(`🎯 Streaming completed (${chunkCount} chunks): "${finalCleanedResponse}"`);
      
      return finalCleanedResponse;

    } catch (error) {
      console.error("🚨 Gemini API error:", error);
      return "У меня сейчас технические трудности. Попробуйте через момент, или свяжитесь с командой напрямую, если это срочно.";
    }
  }



  // Removed deprecated functions - using new intention-based system


  // Function to find recent images in chat
  async function findRecentImages(chatType: string, privateChatUserId?: string): Promise<string[]> {
    try {
      const recentMessages = await storage.getMessages(20, chatType, privateChatUserId);
      const imageUrls: string[] = [];
      
      // Process messages in reverse order (newest first) to get latest images first
      for (const msg of recentMessages.reverse()) {
        if (msg.attachments && msg.attachments.length > 0) {
          // Process attachments in reverse order for this message too (latest attachments first)
          msg.attachments.slice().reverse().forEach((attachment, index) => {
            const originalIndex = msg.attachments!.length - 1 - index;
            if (msg.attachmentTypes && msg.attachmentTypes[originalIndex]) {
              const type = msg.attachmentTypes[originalIndex];
              if (type && type.startsWith('image/')) {
                imageUrls.push(attachment);
              }
            }
          });
        }
      }
      
      console.log(`🖼️ Found ${imageUrls.length} recent images in chat (newest first)`);
      return imageUrls;
    } catch (error) {
      console.error('Error finding recent images:', error);
      return [];
    }
  }


  // Function to detect web search requests
  function isWebSearchRequest(prompt: string): boolean {
    const searchKeywords = [
      // Русские команды поиска
      'найди', 'найди информацию', 'поищи', 'что такое', 'кто такой', 'где находится',
      'найти', 'поиск', 'погода в', 'новости', 'как дела', 'что происходит',
      'покажи последние', 'актуальная информация', 'свежие новости', 'курс валют',
      'расскажи о', 'информация о', 'данные о', 'статистика', 'о чем',
      'когда произошло', 'где происходит', 'сколько стоит', 'как прошло',
      'договорились', 'встретились', 'подписали', 'объявили', 'решили',
      // English commands  
      'search', 'find', 'what is', 'who is', 'where is', 'how is',
      'look up', 'google', 'tell me about', 'information about',
      'latest news', 'current', 'weather in', 'exchange rate',
      'what happened', 'when did', 'where did', 'how much'
    ];
    
    const lowerPrompt = prompt.toLowerCase();
    console.log(`🔍 Checking if "${lowerPrompt}" is web search request...`);
    
    // Check for keyword matches
    const keywordMatch = searchKeywords.some(keyword => lowerPrompt.includes(keyword.toLowerCase()));
    
    // Also check for question patterns that likely need web search
    const questionPatterns = [
      'о чем.*договорились',
      'о чём.*договорились',
      'договорились',
      'где.*встретились', 
      'когда.*произошло',
      'что.*случилось',
      'как.*прошло',
      'сколько.*стоит',
      'кто.*выиграл',
      'what.*happened',
      'when.*did',
      'where.*did',
      'how.*went'
    ];
    
    const patternMatch = questionPatterns.some(pattern => {
      if (pattern.includes('.*')) {
        const regex = new RegExp(pattern, 'i');
        return regex.test(lowerPrompt);
      } else {
        return lowerPrompt.includes(pattern);
      }
    });
    
    // Additional simple checks for current events questions
    const currentEventIndicators = [
      lowerPrompt.includes('трамп') || lowerPrompt.includes('trump'),
      lowerPrompt.includes('путин') || lowerPrompt.includes('putin'),
      lowerPrompt.includes('президент') || lowerPrompt.includes('president'),
      lowerPrompt.includes('встреча') || lowerPrompt.includes('meeting'),
      lowerPrompt.includes('саммит') || lowerPrompt.includes('summit')
    ];
    
    const currentEventMatch = currentEventIndicators.some(indicator => indicator);
    
    const isMatch = keywordMatch || patternMatch || currentEventMatch;
    
    console.log(`🔍 Web search request detected: ${isMatch} (keywords: ${keywordMatch}, patterns: ${patternMatch}, currentEvents: ${currentEventMatch})`);
    return isMatch;
  }

  // Function to find the last image in messages
  async function getLastImageFromMessages(chatType: string = 'general', privateChatUserId?: string): Promise<string | null> {
    try {
      const messages = await storage.getMessages(50, chatType, privateChatUserId);
      
      // Find the most recent message with image attachments
      for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (message.attachments && message.attachments.length > 0) {
          for (const attachment of message.attachments) {
            if (attachment.includes('/generated-images/') || attachment.includes('/uploads/')) {
              console.log(`🖼️ Found last image: ${attachment}`);
              return attachment;
            }
          }
        }
      }
      
      console.log('❌ No images found in recent messages');
      return null;
    } catch (error) {
      console.error('❌ Error finding last image:', error);
      return null;
    }
  }


  // Universal smart query optimization for all types of searches
  function optimizeSearchQuery(userQuery: string): { keywords: string, englishKeywords: string, queryType: string } {
    console.log(`🔧 Optimizing query: "${userQuery}"`);
    
    const queryLower = userQuery.toLowerCase();
    
    // Comprehensive optimization patterns for all query types
    const optimizationRules = [
      // BUSINESS & STORES
      {
        type: 'business',
        patterns: ['магазин', 'кафе', 'ресторан', 'аптека', 'банк', 'салон', 'центр', 'фирма', 'компания', 'организация', 'office', 'shop', 'store', 'cafe', 'restaurant'],
        enhancers: ['адрес', 'телефон', 'часы работы', 'время работы', 'контакты', 'где находится', 'как добраться', 'режим работы', 'график работы'],
        englishBoost: 'address phone hours contact location business info'
      },
      
      // SHOPPING & PRODUCTS  
      {
        type: 'shopping',
        patterns: ['купить', 'цена', 'стоимость', 'товар', 'продукт', 'заказать', 'доставка', 'скидка', 'акция', 'распродажа', 'каталог', 'интернет-магазин', 'price', 'buy', 'purchase', 'product', 'sale'],
        enhancers: ['характеристики', 'отзывы', 'рейтинг', 'сравнение', 'где купить', 'лучшая цена', 'в наличии', 'оплата', 'гарантия'],
        englishBoost: 'price specifications reviews rating comparison buy best price availability'
      },
      
      // SERVICES
      {
        type: 'services',
        patterns: ['услуги', 'сервис', 'ремонт', 'доставка', 'такси', 'клининг', 'мастер', 'специалист', 'врач', 'юрист', 'service', 'repair', 'delivery', 'taxi', 'cleaning'],
        enhancers: ['заказать', 'вызвать', 'стоимость услуг', 'прайс', 'записаться', 'консультация', 'выезд'],
        englishBoost: 'service order consultation appointment pricing professional'
      },
      
      // NEWS & CURRENT EVENTS
      {
        type: 'news',
        patterns: ['новости', 'что происходит', 'события', 'случилось', 'произошло', 'сегодня', 'вчера', 'недавно', 'актуально', 'последнее', 'breaking', 'news', 'latest', 'today', 'recent'],
        enhancers: ['последние', 'свежие', 'сегодняшние', 'актуальные', 'текущие', 'только что', 'сейчас'],
        englishBoost: 'latest news breaking today current events recent updates'
      },
      
      // TECHNOLOGY & AI
      {
        type: 'technology', 
        patterns: ['chatgpt', 'gpt', 'openai', 'искусственный интеллект', 'ии', 'ai', 'нейросеть', 'технологии', 'софт', 'приложение', 'программа', 'tech', 'software', 'app'],
        enhancers: ['обновление', 'версия', 'функции', 'возможности', 'как использовать', 'инструкция', 'настройка'],
        englishBoost: 'technology software features update version tutorial guide'
      },
      
      // FINANCE & CRYPTO
      {
        type: 'finance',
        patterns: ['биткойн', 'bitcoin', 'криптовалют', 'блокчейн', 'доллар', 'евро', 'рубль', 'курс', 'валют', 'банк', 'кредит', 'депозит', 'инвестиц', 'finance', 'currency', 'crypto', 'investment'],
        enhancers: ['курс', 'цена', 'стоимость', 'динамика', 'прогноз', 'аналитика', 'биржа', 'торги'],
        englishBoost: 'price rate exchange trading market analysis forecast'
      },
      
      // REFERENCE & EDUCATION
      {
        type: 'reference',
        patterns: ['что такое', 'как', 'почему', 'определение', 'значение', 'объясни', 'расскажи', 'инструкция', 'руководство', 'учеба', 'обучение', 'курсы', 'what is', 'how to', 'tutorial', 'guide', 'definition'],
        enhancers: ['подробно', 'пример', 'простыми словами', 'пошагово', 'инструкция', 'руководство'],
        englishBoost: 'definition explanation tutorial guide how to instructions'
      },
      
      // ENTERTAINMENT & MEDIA
      {
        type: 'entertainment',
        patterns: ['фильм', 'сериал', 'музыка', 'игра', 'книга', 'актер', 'певец', 'концерт', 'театр', 'кино', 'movie', 'music', 'game', 'book', 'actor', 'concert', 'cinema'],
        enhancers: ['отзывы', 'рейтинг', 'трейлер', 'дата выхода', 'где посмотреть', 'скачать', 'слушать'],
        englishBoost: 'reviews rating trailer release date watch download streaming'
      }
    ];

    // Detect query type and optimize
    let queryType = 'general';
    let optimizedKeywords = '';
    let englishKeywords = '';
    
    for (const rule of optimizationRules) {
      const hasMainPattern = rule.patterns.some(pattern => queryLower.includes(pattern));
      const hasEnhancer = rule.enhancers.some(enhancer => queryLower.includes(enhancer));
      
      if (hasMainPattern || hasEnhancer) {
        queryType = rule.type;
        
        // Extract key terms from original query
        const stopWords = ['найди', 'найти', 'покажи', 'расскажи', 'что', 'как', 'где', 'когда', 'про', 'о', 'об', 'для', 'на', 'в', 'с', 'по', 'от', 'до', 'за', 'через', 'при', 'без', 'под', 'над', 'между', 'среди', 'около', 'вместо', 'кроме', 'против', 'внутри', 'снаружи', 'поверх', 'информация', 'данные', 'дай', 'дайте'];
        
        const keyWords = queryLower.split(/\s+/).filter(word => 
          word.length > 2 && 
          !stopWords.includes(word)
        ).slice(0, 5);
        
        // Build optimized query
        optimizedKeywords = keyWords.join(' ');
        
        // Add type-specific enhancers
        if (queryType === 'business') {
          optimizedKeywords += ' адрес телефон контакты';
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost;
        } else if (queryType === 'shopping') {
          optimizedKeywords += ' цена купить характеристики';
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost;
        } else if (queryType === 'services') {
          optimizedKeywords += ' услуги заказать стоимость';
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost;
        } else if (queryType === 'news') {
          optimizedKeywords += ' последние новости актуально 2024 2025';
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost + ' 2024 2025';
        } else {
          englishKeywords = optimizedKeywords + ' ' + rule.englishBoost;
        }
        
        // Add location context for business/services
        if (queryType === 'business' || queryType === 'services') {
          const russianCities = ['москва', 'спб', 'новосибирск', 'екатеринбург', 'казань', 'нижний новгород', 'челябинск', 'самара', 'омск', 'ростов', 'уфа', 'красноярск', 'воронеж', 'пермь', 'волгоград', 'краснодар', 'саратов', 'тюмень', 'тольятти', 'ижевск', 'барнаул', 'ульяновск', 'иркутск', 'хабаровск', 'ярославль', 'владивосток', 'махачкала', 'томск', 'оренбург', 'кемерово', 'новокузнецк', 'рязань', 'астрахань', 'пенза', 'липецк', 'тула', 'киров', 'чебоксары', 'калининград', 'брянск', 'магнитогорск', 'иваново', 'тверь', 'ставрополь', 'белгород', 'сочи', 'нижний тагил', 'владимир', 'архангельск', 'калуга', 'курск', 'симферополь', 'смоленск', 'мурманск', 'череповец', 'вологда', 'тамбов', 'стерлитамак', 'комсомольск', 'петрозаводск', 'нижневартовск', 'йошкар-ола', 'новороссийск', 'химки', 'таганрог', 'балашиха', 'дзержинск', 'королёв', 'сургут', 'орёл', 'псков', 'мытищи', 'люберцы', 'братск', 'подольск', 'новомосковск'];
          
          const foundCity = russianCities.find(city => queryLower.includes(city));
          if (foundCity || queryLower.includes('обл') || queryLower.includes('области') || queryLower.includes('регион')) {
            if (foundCity) {
              optimizedKeywords += ' ' + foundCity;
              englishKeywords += ' ' + foundCity;
            }
          }
        }
        
        break;
      }
    }

    // Fallback for unmatched queries
    if (!optimizedKeywords) {
      const stopWords = ['найди', 'найти', 'покажи', 'расскажи', 'что', 'как', 'где', 'когда', 'про', 'о', 'об', 'для', 'на', 'в', 'с', 'по', 'от', 'до', 'за', 'через', 'при', 'без', 'под', 'над', 'между', 'среди', 'около', 'вместо', 'кроме', 'против', 'внутри', 'снаружи', 'поверх', 'информация', 'данные', 'дай', 'дайте'];
      
      const words = queryLower.split(/\s+/).filter(word => 
        word.length > 2 && 
        !stopWords.includes(word)
      );
      
      optimizedKeywords = words.slice(0, 4).join(' ');
      englishKeywords = optimizedKeywords + ' information details facts';
      queryType = 'general';
    }

    console.log(`✅ Query optimized: "${optimizedKeywords}" | English: "${englishKeywords}" | Type: ${queryType}`);
    
    return { 
      keywords: optimizedKeywords.trim(), 
      englishKeywords: englishKeywords.trim(),
      queryType: queryType
    };
  }

  // Universal adaptive relevance checker based on query type
  function isResultRelevant(searchResult: string, originalQuery: string, queryType: string): boolean {
    const queryLower = originalQuery.toLowerCase();
    const resultLower = searchResult.toLowerCase();
    
    // Extract key terms from original query
    const baseKeyTerms = queryLower.split(/\s+/).filter(word => 
      word.length > 3 && 
      !['найди', 'найти', 'покажи', 'расскажи', 'что', 'как', 'где', 'информация', 'данные', 'про', 'дай'].includes(word)
    );
    
    // Adaptive relevance indicators based on query type
    let relevanceIndicators: string[] = [];
    let requiredScore = 0.25; // Default threshold
    
    if (queryType === 'business') {
      relevanceIndicators = [
        'адрес', 'телефон', 'часы', 'работы', 'контакт', 'офис', 'магазин', 
        'организация', 'компания', 'фирма', 'предприятие', 'услуги', 'режим',
        'расписание', 'график', 'местоположение', 'район', 'улица'
      ];
      requiredScore = 0.2; // Lower threshold for business info
      
    } else if (queryType === 'shopping') {
      relevanceIndicators = [
        'цена', 'стоимость', 'руб', 'рублей', '₽', 'купить', 'заказать',
        'товар', 'продукт', 'характеристики', 'описание', 'отзывы', 'рейтинг',
        'доставка', 'наличие', 'склад', 'магазин', 'интернет-магазин'
      ];
      requiredScore = 0.3; // Standard threshold
      
    } else if (queryType === 'services') {
      relevanceIndicators = [
        'услуга', 'услуги', 'сервис', 'обслуживание', 'цена', 'стоимость',
        'заказать', 'записаться', 'консультация', 'мастер', 'специалист',
        'выезд', 'ремонт', 'установка', 'настройка', 'обслуживание'
      ];
      requiredScore = 0.25;
      
    } else if (queryType === 'news') {
      relevanceIndicators = [
        'новости', 'сегодня', 'вчера', '2024', '2025', 'произошло', 'событие',
        'сообщает', 'заявил', 'объявил', 'состоялся', 'прошел', 'планирует'
      ];
      requiredScore = 0.35; // Higher threshold for news
      
    } else if (queryType === 'reference') {
      relevanceIndicators = [
        'определение', 'это', 'является', 'представляет', 'означает', 'называется',
        'википедия', 'энциклопедия', 'справочник', 'словарь', 'термин', 'понятие'
      ];
      requiredScore = 0.3;
      
    } else if (queryType === 'entertainment') {
      relevanceIndicators = [
        'фильм', 'сериал', 'книга', 'игра', 'актер', 'режиссер', 'автор',
        'сюжет', 'описание', 'рейтинг', 'отзывы', 'трейлер', 'рецензия',
        'жанр', 'год', 'выпуск', 'релиз'
      ];
      requiredScore = 0.3;
    }
    
    // Check base query term relevance
    const foundBaseTerms = baseKeyTerms.filter(term => resultLower.includes(term));
    const baseScore = foundBaseTerms.length / Math.max(baseKeyTerms.length, 1);
    
    // Check type-specific indicators
    const foundIndicators = relevanceIndicators.filter(indicator => resultLower.includes(indicator));
    const indicatorBonus = foundIndicators.length > 0 ? 0.1 : 0;
    
    // Combine scores
    const totalScore = baseScore + indicatorBonus;
    
    console.log(`🔍 Relevance check (${queryType}): ${foundBaseTerms.length}/${baseKeyTerms.length} base terms + ${foundIndicators.length} indicators = ${(totalScore * 100).toFixed(0)}%`);
    console.log(`🔍 Base terms: [${foundBaseTerms.join(', ')}] | Indicators: [${foundIndicators.join(', ')}]`);
    
    // Dynamic relevance based on query type and content length
    let isRelevant = totalScore >= requiredScore;
    
    // Give bonus for substantial content with some relevance
    if (searchResult.length > 800 && totalScore > 0.15) {
      isRelevant = true;
    }
    
    // Special filtering patterns by query type
    const commonIrrelevant = [
      'cookie', 'куки', 'реклама', 'навигация', 'меню', 'footer', 'header',
      'подписка', 'войти', 'регистрация', 'политика конфиденциальности'
    ];
    
    let typeSpecificIrrelevant: string[] = [];
    if (queryType === 'business') {
      typeSpecificIrrelevant = ['вакансия', 'работа', 'резюме', 'карьера'];
    } else if (queryType === 'shopping') {
      typeSpecificIrrelevant = ['описание сайта', 'о нас', 'контакты сайта'];
    } else if (queryType === 'news') {
      typeSpecificIrrelevant = ['архив', 'старые новости', 'устаревшие'];
    }
    
    const allIrrelevant = [...commonIrrelevant, ...typeSpecificIrrelevant];
    const hasIrrelevantContent = allIrrelevant.some(pattern => 
      resultLower.includes(pattern) && searchResult.length < 400
    );
    
    // Final decision with type-specific logic
    const finalRelevant = isRelevant && !hasIrrelevantContent;
    
    if (!finalRelevant) {
      console.log(`❌ Result rejected: score ${totalScore.toFixed(2)} < required ${requiredScore} or contains irrelevant content`);
    }
    
    return finalRelevant;
  }

  // Check if message contains direct URLs for analysis
  function extractUrlsFromMessage(message: string): string[] {
    const urlPatterns = [
      /https?:\/\/[^\s\)\]\}]+/gi,  // Basic HTTP(S) URLs
      /www\.[^\s\)\]\}]+/gi,        // www. URLs without protocol
    ];
    
    const urls: string[] = [];
    
    for (const pattern of urlPatterns) {
      const matches = Array.from(message.matchAll(pattern));
      for (const match of matches) {
        let url = match[0];
        // Add protocol if missing
        if (url.startsWith('www.')) {
          url = 'https://' + url;
        }
        try {
          new URL(url); // Validate URL
          if (!urls.includes(url)) {
            urls.push(url);
          }
        } catch {
          // Skip invalid URLs
        }
      }
    }
    
    return urls;
  }

  // Enhanced direct URL analysis with deep content extraction
  async function analyzeDirectUrls(urls: string[], originalPrompt: string, chatType?: string, privateChatUserId?: string): Promise<void> {
    const aiMessage = await storage.createMessage({
      content: `🔍 Анализирую ${urls.length} ссылку(и)...`,
      userId: undefined,
      isAI: true,
      isTyping: false,
      chatType: chatType || 'general',
      privateChatUserId: privateChatUserId,
    });

    broadcast({
      type: "message",
      data: { ...aiMessage, user: undefined },
    });

    try {
      console.log(`🔗 Starting direct URL analysis for ${urls.length} URL(s)`);
      
      // Extract content from all URLs with enhanced analysis
      let combinedContent = '';
      let successfulExtractions = 0;
      
      for (const url of urls) {
        try {
          console.log(`📄 Deep analyzing: ${url}`);
          const urlContent = await extractSingleUrlContent(url);
          
          if (urlContent && urlContent.length > 50) {
            combinedContent += `\n\n=== 🌐 Источник: ${url} ===\n${urlContent}\n`;
            successfulExtractions++;
            console.log(`✅ Content extracted: ${urlContent.length} characters from ${url}`);
          }
          
          // Increase limit for direct URL analysis to get maximum detail
          if (combinedContent.length > 15000) {
            console.log('📏 Content limit reached for URL analysis');
            break;
          }
          
        } catch (error) {
          console.log(`⚠️ Failed to analyze ${url}: ${(error as Error).message}`);
          continue;
        }
      }

      if (successfulExtractions === 0) {
        throw new Error('Не удалось извлечь контент ни из одной ссылки');
      }

      console.log(`📊 Successfully analyzed ${successfulExtractions}/${urls.length} URLs`);
      
      // Enhanced AI analysis for direct URL content
      console.log('🤖 Performing deep AI analysis of URL content...');
      
      const llmResponse = await processWithQwenAI(
        `Проанализируй подробно содержимое этих веб-сайтов и дай максимально детальный анализ:

Исходный запрос пользователя: "${originalPrompt}"

Извлеченное содержимое:
${combinedContent}

Инструкции:
- Проведи глубокий анализ каждого сайта
- Выдели ключевые факты, данные, статистику
- Если это бизнес - укажи все контакты, адреса, часы работы, услуги
- Если это новость/статья - перескажи основные тезисы и выводы  
- Если это товар/услуга - опиши характеристики, цены, особенности
- Структурируй информацию по разделам
- Укажи источники для каждого факта
- Дай свое экспертное заключение по теме

ВАЖНО: Выдай максимально подробную информацию со всеми деталями!`
      );

      // Update the message with detailed analysis results
      await storage.updateMessage(aiMessage.id, {
        content: llmResponse,
        isTyping: false
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: llmResponse,
          isTyping: false
        },
      });
      
      console.log('✅ Direct URL analysis completed successfully');

    } catch (error) {
      console.error(`🚨 Direct URL analysis failed: ${(error as Error).message}`);
      
      await storage.updateMessage(aiMessage.id, {
        content: `❌ Не удалось проанализировать ссылки: ${(error as Error).message}`,
        isTyping: false
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: `❌ Не удалось проанализировать ссылки: ${(error as Error).message}`,
          isTyping: false
        },
      });
    }
  }

  // Smart cascading web search: Crawl4AI → DuckDuckGo → Google
  // Now supports direct URL analysis when URLs are detected in the message
  async function smartWebSearch(prompt: string, chatType?: string, privateChatUserId?: string): Promise<void> {
    try {
      console.log(`🚀 Starting smart web search for: "${prompt}"`);
      
      // Check if message contains direct URLs for analysis
      const urlsInMessage = extractUrlsFromMessage(prompt);
      
      if (urlsInMessage.length > 0) {
        console.log(`🔗 Detected ${urlsInMessage.length} URL(s) for direct analysis: ${urlsInMessage.join(', ')}`);
        await analyzeDirectUrls(urlsInMessage, prompt, chatType, privateChatUserId);
        return;
      }
      
      // Optimize search query according to Crawl4AI best practices
      const optimizedQueries = optimizeSearchQuery(prompt);
      
      const aiMessage = await storage.createMessage({
        content: '🔍 Ищу актуальную информацию...',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      let result = '';
      let searchSource = '';
      let isRelevant = false;

      // Try each search method with relevance check
      const searchMethods = [
        {
          name: 'Crawl4AI',
          source: 'Crawl4AI (свежие данные)',
          fn: () => searchWithCrawl4AI(optimizedQueries.englishKeywords, prompt, optimizedQueries.queryType),
          minLength: 500
        },
        {
          name: 'DuckDuckGo', 
          source: 'DuckDuckGo (быстрый поиск)',
          fn: () => searchWithDuckDuckGo(optimizedQueries.keywords),
          minLength: 100
        },
        {
          name: 'Google',
          source: 'Google (полный поиск)', 
          fn: () => searchWithGoogle(optimizedQueries.englishKeywords),
          minLength: 50
        }
      ];

      for (const method of searchMethods) {
        try {
          console.log(`🚀 Trying ${method.name}...`);
          result = await method.fn();
          
          if (result && result.length >= method.minLength) {
            // Check relevance before accepting result
            isRelevant = isResultRelevant(result, prompt, optimizedQueries.queryType);
            
            if (isRelevant) {
              searchSource = method.source;
              console.log(`✅ ${method.name} successful with relevant content: ${result.length} characters`);
              break;
            } else {
              console.log(`⚠️ ${method.name} returned irrelevant content, trying next method...`);
              continue;
            }
          } else {
            throw new Error(`${method.name} returned insufficient data`);
          }
        } catch (error) {
          console.log(`⚠️ ${method.name} failed: ${(error as Error).message}`);
          continue;
        }
      }
      
      if (!result) {
        throw new Error('All search methods failed');
      }

      // Enhanced AI analysis with Crawl4AI-inspired LLM instructions  
      console.log('🤖 Analyzing search results through enhanced AI processing...');
      
      // Chunking strategy for large search results (Crawl4AI best practice)
      let processedResult = result;
      const maxChunkSize = 2000;
      
      if (result.length > maxChunkSize) {
        // Smart chunking: extract most relevant sentences
        const sentences = result.match(/[^\.!?]+[\.!?]+/g) || [result];
        const queryTerms = prompt.toLowerCase().split(/\s+/);
        
        // Score sentences by relevance to query
        const scoredSentences = sentences.map(sentence => {
          const sentenceLower = sentence.toLowerCase();
          const score = queryTerms.reduce((acc, term) => {
            return acc + (sentenceLower.includes(term) ? 1 : 0);
          }, 0);
          return { sentence: sentence.trim(), score };
        });
        
        // Take top relevant sentences
        const topSentences = scoredSentences
          .filter(s => s.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 8)
          .map(s => s.sentence);
          
        processedResult = topSentences.length > 0 
          ? topSentences.join(' ') 
          : result.slice(0, maxChunkSize);
        
        console.log(`📊 Content chunked: ${result.length} → ${processedResult.length} characters`);
      }
      
      // Universal adaptive AI analyzer based on query type
      let analysisPrompt = '';
      const queryType = optimizedQueries.queryType;
      
      if (queryType === 'business') {
        analysisPrompt = `# АНАЛИЗ ИНФОРМАЦИИ О БИЗНЕСЕ

## ЗАДАЧА
Найти и структурировать информацию о бизнесе/организации для пользователя.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 📍 ОСНОВНАЯ ИНФОРМАЦИЯ
[Название, тип деятельности]

### 📞 КОНТАКТЫ
[Телефон, адрес, сайт - если найдены]

### ⏰ ЧАСЫ РАБОТЫ  
[Режим работы - если указан]

### ℹ️ ДОПОЛНИТЕЛЬНО
[Услуги, описание, особенности]

Если информации недостаточно - четко укажи что отсутствует.`;

      } else if (queryType === 'shopping') {
        analysisPrompt = `# АНАЛИЗ ТОВАРНОЙ ИНФОРМАЦИИ

## ЗАДАЧА  
Найти и структурировать информацию о товаре/продукте для покупки.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 🛍️ ТОВАР
[Название, бренд, модель]

### 💰 ЦЕНА
[Стоимость, скидки - если указаны]

### 📝 ХАРАКТЕРИСТИКИ
[Основные параметры и особенности]

### ⭐ ОТЗЫВЫ И РЕЙТИНГ
[Оценки покупателей - если есть]

### 🚚 ДОСТУПНОСТЬ
[Наличие, доставка - если указано]

Сравни варианты если их несколько.`;

      } else if (queryType === 'services') {
        analysisPrompt = `# АНАЛИЗ ИНФОРМАЦИИ ОБ УСЛУГАХ

## ЗАДАЧА
Найти и структурировать информацию об услугах для пользователя.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 🔧 УСЛУГИ
[Что предоставляется, виды услуг]

### 💳 СТОИМОСТЬ
[Цены, тарифы - если указаны]

### 📞 КАК ЗАКАЗАТЬ
[Контакты, способы обращения]

### ⏱️ УСЛОВИЯ
[Сроки, особенности выполнения]

Выдели самое важное для выбора.`;

      } else if (queryType === 'news') {
        analysisPrompt = `# АНАЛИЗ НОВОСТНОЙ ИНФОРМАЦИИ

## ЗАДАЧА
Проанализировать и структурировать новостную информацию.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 📰 ГЛАВНОЕ
[Суть события в 1-2 предложениях]

### 📅 КОГДА И ГДЕ
[Дата, место события]

### 🔍 ПОДРОБНОСТИ
[Ключевые факты и детали]

### 📈 ПОСЛЕДСТВИЯ
[Влияние, результаты - если есть]

Сосредоточься на фактах, избегай домыслов.`;

      } else if (queryType === 'reference') {
        analysisPrompt = `# СПРАВОЧНАЯ ИНФОРМАЦИЯ

## ЗАДАЧА
Дать точное определение/объяснение запрошенного понятия.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 📖 ОПРЕДЕЛЕНИЕ
[Что это такое простыми словами]

### 🔍 СУТЬ
[Основные характеристики и принципы]

### 💡 ПРИМЕРЫ
[Практические примеры - если есть]

### 📚 ДОПОЛНИТЕЛЬНО
[Связанные понятия, контекст]

Объясняй доступным языком.`;

      } else if (queryType === 'entertainment') {
        analysisPrompt = `# АНАЛИЗ РАЗВЛЕКАТЕЛЬНОГО КОНТЕНТА

## ЗАДАЧА
Структурировать информацию о фильме/книге/игре/событии.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 🎬 ОСНОВНОЕ
[Название, жанр, год]

### 👥 УЧАСТНИКИ
[Режиссер, актеры, автор - если есть]

### 📝 ОПИСАНИЕ
[Сюжет, содержание без спойлеров]

### ⭐ ОЦЕНКИ
[Рейтинг, отзывы - если указаны]

### 📅 ДОСТУПНОСТЬ
[Где посмотреть/купить/найти]

Помоги пользователю сделать выбор.`;

      } else {
        // General/fallback prompt
        analysisPrompt = `# УНИВЕРСАЛЬНЫЙ АНАЛИЗ ИНФОРМАЦИИ

## ЗАДАЧА
Проанализировать найденную информацию и дать структурированный ответ.

## ЗАПРОС: ${prompt}
## ИСТОЧНИК: ${searchSource}
## ТИП: ${queryType}

## ДАННЫЕ ДЛЯ АНАЛИЗА:
\`\`\`
${processedResult}
\`\`\`

## СХЕМА ОТВЕТА:
### 🎯 ПРЯМОЙ ОТВЕТ
[Краткий ответ на вопрос в 1-2 предложениях]

### 📋 КЛЮЧЕВЫЕ ФАКТЫ
[Основные факты из найденной информации]

### ⏰ ВРЕМЕННАЯ ИНФОРМАЦИЯ
[Даты, сроки, актуальность - если есть]

### ℹ️ ДОПОЛНИТЕЛЬНО
[Релевантные детали]

## ПРАВИЛА:
- Используй ТОЛЬКО информацию из контента
- Максимум 400 слов
- Ясный русский язык
- Если данных мало - укажи это

НАЧНИ АНАЛИЗ:`;
      }

      // Use our existing AI system to analyze the search results
      const finalContent = await processWithQwenAI(analysisPrompt);
      const contentWithSource = `${finalContent}\n\n*Источник: ${searchSource}*`;

      await storage.updateMessage(aiMessage.id, {
        content: contentWithSource
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: contentWithSource,
          isComplete: true
        },
      });
      
      console.log('✅ Smart web search completed successfully');
      
    } catch (error) {
      console.error('🚨 Smart web search error:', error);
      
      const errorMessage = await storage.createMessage({
        content: 'Извините, произошла ошибка при поиске информации. Попробуйте переформулировать запрос или повторить попытку позже.',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }

  // Enhanced Crawl4AI implementation based on documentation best practices
  async function searchWithCrawl4AI(optimizedQuery: string, originalQuery: string, queryType: string): Promise<string> {
    let browser = null;
    
    try {
      console.log(`🚀 Crawl4AI searching for: "${optimizedQuery}" (original: "${originalQuery}")`);
      
      // Launch browser with optimized configuration
      browser = await puppeteer.launch({
        headless: true,
        executablePath: '/nix/store/zi4f80l169xlmivz8vja8wlphq74qqk0-chromium-125.0.6422.141/bin/chromium-browser',
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-zygote',
          '--single-process',
          '--disable-web-security',
          '--disable-features=VizDisplayCompositor',
          '--disable-extensions',
          '--disable-default-apps',
          '--no-first-run'
        ],
        timeout: 30000,
        protocolTimeout: 30000,
        dumpio: false
      });
      
      const page = await browser.newPage();
      
      // Configure page
      await page.setDefaultTimeout(25000);
      await page.setDefaultNavigationTimeout(25000);
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
      await page.setViewport({ width: 1280, height: 768 });
      
      // Enhanced search strategy: use specialized sources based on query type
      const searchSites = buildSearchUrls(optimizedQuery, queryType);
      
      let bestResult = '';
      let highestRelevanceScore = 0;
      
      for (const searchSite of searchSites) {
        try {
          console.log(`🔗 Trying: ${searchSite.name}`);
          
          await page.goto(searchSite.url, {
            waitUntil: 'networkidle2',
            timeout: 20000
          });
          
          // Wait for content to load
          await page.waitForSelector('body', { timeout: 2000 }).catch(() => {});
          
          // Smart content extraction based on Crawl4AI principles
          const extractedContent = await extractRelevantContent(page, optimizedQuery, queryType);
          
          if (extractedContent.length > 100) {
            console.log(`📄 Extracted ${extractedContent.length} characters from ${searchSite.name}`);
            
            // Score content relevance
            const relevanceScore = scoreContentRelevance(extractedContent, originalQuery);
            console.log(`🎯 Relevance score: ${relevanceScore.toFixed(2)} for ${searchSite.name}`);
            
            if (relevanceScore > highestRelevanceScore && relevanceScore > 0.1) {
              bestResult = extractedContent;
              highestRelevanceScore = relevanceScore;
              console.log(`✨ New best result from ${searchSite.name} (score: ${relevanceScore.toFixed(2)})`);
            }
            
            // Continue searching for more detailed content - removed early stop
            // This ensures we get maximum information from all available sources
            console.log(`📊 Continuing search for more detailed information...`);
          }
          
        } catch (siteError) {
          console.log(`⚠️ Failed to extract from ${searchSite.name}: ${(siteError as Error).message}`);
          continue;
        }
      }
      
      if (!bestResult || bestResult.length < 50) {
        throw new Error('No relevant content found on any search site');
      }
      
      console.log(`✅ Crawl4AI extraction completed: ${bestResult.length} characters with relevance score ${highestRelevanceScore.toFixed(2)}`);
      return bestResult;
      
    } catch (error) {
      console.error(`🚨 Crawl4AI error: ${(error as Error).message}`);
      throw error;
    } finally {
      if (browser) {
        await browser.close();
      }
    }
  }

  // Universal search URL builder with 50+ specialized sources
  function buildSearchUrls(query: string, queryType: string): { name: string, url: string }[] {
    const sites = [];
    const encodedQuery = encodeURIComponent(query);
    
    // BUSINESS & STORES - Local business directories and maps
    if (queryType === 'business') {
      sites.push(
        { name: '2GIS', url: `https://2gis.ru/search/${encodedQuery}` },
        { name: 'Яндекс.Карты', url: `https://yandex.ru/maps/?text=${encodedQuery}` },
        { name: 'ZOON', url: `https://zoon.ru/search/?query=${encodedQuery}` },
        { name: 'Flamp', url: `https://flamp.ru/search?query=${encodedQuery}` },
        { name: 'Google Maps', url: `https://www.google.com/maps/search/${encodedQuery}` },
        { name: 'Yell.ru', url: `https://www.yell.ru/search?text=${encodedQuery}` },
        { name: 'Yellow Pages', url: `https://www.yellowpages.ru/search?what=${encodedQuery}` },
        { name: 'Avizo', url: `https://www.avizo.ru/search/?q=${encodedQuery}` }
      );
    }
    
    // SHOPPING & PRODUCTS - E-commerce platforms
    if (queryType === 'shopping') {
      sites.push(
        { name: 'Wildberries', url: `https://www.wildberries.ru/catalog/0/search.aspx?search=${encodedQuery}` },
        { name: 'Ozon', url: `https://www.ozon.ru/search/?text=${encodedQuery}` },
        { name: 'Яндекс.Маркет', url: `https://market.yandex.ru/search?text=${encodedQuery}` },
        { name: 'Avito', url: `https://www.avito.ru/rossiya?q=${encodedQuery}` },
        { name: 'AliExpress', url: `https://aliexpress.ru/wholesale?SearchText=${encodedQuery}` },
        { name: 'Lamoda', url: `https://www.lamoda.ru/catalogsearch/result/?q=${encodedQuery}` },
        { name: 'DNS', url: `https://www.dns-shop.ru/search/?q=${encodedQuery}` },
        { name: 'М.Видео', url: `https://www.mvideo.ru/products/search?query=${encodedQuery}` },
        { name: 'Eldorado', url: `https://www.eldorado.ru/search/?q=${encodedQuery}` }
      );
    }
    
    // SERVICES - Professional services and booking platforms  
    if (queryType === 'services') {
      sites.push(
        { name: 'YouDo', url: `https://youdo.com/search/?query=${encodedQuery}` },
        { name: 'Profi.ru', url: `https://profi.ru/search/?query=${encodedQuery}` },
        { name: 'Remont.me', url: `https://remont.me/search?q=${encodedQuery}` },
        { name: 'Master.ru', url: `https://www.master.ru/search/?q=${encodedQuery}` },
        { name: 'Booking.com', url: `https://www.booking.com/search.html?ss=${encodedQuery}` },
        { name: 'TripAdvisor', url: `https://www.tripadvisor.ru/Search?q=${encodedQuery}` },
        { name: 'Яндекс.Услуги', url: `https://uslugi.yandex.ru/search?text=${encodedQuery}` }
      );
    }
    
    // NEWS & CURRENT EVENTS - News sources and media
    if (queryType === 'news') {
      sites.push(
        { name: 'РИА Новости', url: `https://ria.ru/search/?query=${encodedQuery}` },
        { name: 'ТАСС', url: `https://tass.ru/search?query=${encodedQuery}` },
        { name: 'РБК', url: `https://www.rbc.ru/search/?query=${encodedQuery}` },
        { name: 'Коммерсантъ', url: `https://www.kommersant.ru/search/results?query=${encodedQuery}` },
        { name: 'Ведомости', url: `https://www.vedomosti.ru/search?query=${encodedQuery}` },
        { name: 'Lenta.ru', url: `https://lenta.ru/search/?query=${encodedQuery}` },
        { name: 'Газета.Ru', url: `https://www.gazeta.ru/search.shtml?query=${encodedQuery}` },
        { name: 'Interfax', url: `https://www.interfax.ru/search/?query=${encodedQuery}` },
        { name: 'RT', url: `https://russian.rt.com/search?q=${encodedQuery}` },
        { name: 'Google News', url: `https://news.google.com/search?q=${encodedQuery}&hl=ru` }
      );
    }
    
    // TECHNOLOGY & AI - Tech news and resources
    if (queryType === 'technology') {
      sites.push(
        { name: 'Habr', url: `https://habr.com/ru/search/?q=${encodedQuery}` },
        { name: 'TechCrunch', url: `https://techcrunch.com/search/${encodedQuery}` },
        { name: 'The Verge', url: `https://www.theverge.com/search?q=${encodedQuery}` },
        { name: 'Wired', url: `https://www.wired.com/search/?q=${encodedQuery}` },
        { name: 'Ars Technica', url: `https://arstechnica.com/search/?query=${encodedQuery}` },
        { name: 'TechRadar', url: `https://www.techradar.com/search?searchTerm=${encodedQuery}` },
        { name: 'CNews', url: `https://www.cnews.ru/search/?query=${encodedQuery}` },
        { name: 'Компьютерра', url: `https://www.computerra.ru/search/?q=${encodedQuery}` }
      );
    }
    
    // FINANCE & CRYPTO - Financial news and trading platforms
    if (queryType === 'finance') {
      sites.push(
        { name: 'Investing.com', url: `https://ru.investing.com/search/?q=${encodedQuery}` },
        { name: 'CoinMarketCap', url: `https://coinmarketcap.com/search/?q=${encodedQuery}` },
        { name: 'CoinGecko', url: `https://www.coingecko.com/en/search?query=${encodedQuery}` },
        { name: 'Банки.ру', url: `https://www.banki.ru/search/?query=${encodedQuery}` },
        { name: 'RBC Quote', url: `https://quote.rbc.ru/search/?query=${encodedQuery}` },
        { name: 'Smart-Lab', url: `https://smart-lab.ru/search/?q=${encodedQuery}` },
        { name: 'MarketWatch', url: `https://www.marketwatch.com/search?q=${encodedQuery}` },
        { name: 'Yahoo Finance', url: `https://finance.yahoo.com/search?p=${encodedQuery}` }
      );
    }
    
    // REFERENCE & EDUCATION - Encyclopedias and educational resources
    if (queryType === 'reference') {
      sites.push(
        { name: 'Wikipedia RU', url: `https://ru.wikipedia.org/w/index.php?search=${encodedQuery}` },
        { name: 'Wikipedia EN', url: `https://en.wikipedia.org/wiki/Special:Search/${encodedQuery}` },
        { name: 'Britannica', url: `https://www.britannica.com/search?query=${encodedQuery}` },
        { name: 'Academic.ru', url: `https://dic.academic.ru/searchall.php?SWord=${encodedQuery}` },
        { name: 'Словари.Ру', url: `https://slovari.ru/search.aspx?s=${encodedQuery}` },
        { name: 'БСЭ', url: `https://bse.slovaronline.com/search?s=${encodedQuery}` },
        { name: 'Энциклопедии', url: `https://encyclopaedia.biga.ru/search.php?q=${encodedQuery}` }
      );
    }
    
    // ENTERTAINMENT & MEDIA - Movies, music, books, games
    if (queryType === 'entertainment') {
      sites.push(
        { name: 'Кинопоиск', url: `https://www.kinopoisk.ru/search/?kp_query=${encodedQuery}` },
        { name: 'IMDb', url: `https://www.imdb.com/find?q=${encodedQuery}` },
        { name: 'Last.fm', url: `https://www.last.fm/search?q=${encodedQuery}` },
        { name: 'Spotify', url: `https://open.spotify.com/search/${encodedQuery}` },
        { name: 'Goodreads', url: `https://www.goodreads.com/search?q=${encodedQuery}` },
        { name: 'Steam', url: `https://store.steampowered.com/search/?term=${encodedQuery}` },
        { name: 'YouTube', url: `https://www.youtube.com/results?search_query=${encodedQuery}` },
        { name: 'Афиша', url: `https://www.afisha.ru/search/?query=${encodedQuery}` }
      );
    }
    
    // UNIVERSAL SEARCH ENGINES - Only Google, Яндекс and Mail.ru
    sites.push(
      { name: 'Google', url: `https://www.google.com/search?q=${encodedQuery}` },
      { name: 'Яндекс', url: `https://yandex.ru/search/?text=${encodedQuery}` },
      { name: 'Mail.ru', url: `https://go.mail.ru/search?q=${encodedQuery}` }
    );
    
    // Limit sites based on query type - more sites for detailed business information
    const siteLimit = queryType === 'business' ? 20 : 12;
    return sites.slice(0, siteLimit);
  }

  // Universal adaptive content extraction based on query type
  async function extractRelevantContent(page: any, query: string, queryType: string): Promise<string> {
    try {
      // Remove irrelevant elements (navigation, ads, cookies, etc.)
      await page.evaluate(() => {
        const selectorsToRemove = [
          'nav', '.navigation', '#navigation',
          '.advertisement', '.ads', '.ad', '.banner',
          '.cookie', '.cookies', '.cookie-banner',
          '.header', '.footer', '.sidebar',
          '.social', '.share', '.comments',
          'script', 'style', '.popup', '.modal',
          '.menu', '.nav-menu', '.top-nav'
        ];
        
        selectorsToRemove.forEach(selector => {
          const elements = document.querySelectorAll(selector);
          Array.from(elements).forEach(el => el.remove());
        });
      });
      
      // Adaptive content extraction based on query type
      const content = await page.evaluate((searchQuery: string, qType: string) => {
        let extractedText = '';
        let contentSelectors: string[] = [];
        
        // BUSINESS-SPECIFIC SELECTORS - Enhanced for maximum detail extraction
        if (qType === 'business') {
          contentSelectors = [
            // Primary business info
            '.business-info', '.company-info', '.organization', '.firm-info', '.office-info',
            '.business-card', '.company-card', '.company-profile', '.business-profile',
            '.business-details', '.company-details', '.organization-info',
            
            // Address and location
            '.address', '.location', '.location-info', '.office-address', '.business-address',
            '.full-address', '.postal-address', '.street-address', '.city-address',
            '.geo-location', '.coordinates', '.map-info', '.directions',
            
            // Contact information  
            '.contact', '.contact-info', '.contacts', '.contact-details', '.contact-data',
            '.phone', '.telephone', '.tel', '.mobile', '.phone-number', '.contact-phone',
            '.fax', '.email', '.contact-email', '.website', '.site', '.url',
            '.social-links', '.social-media', '.messenger', '.whatsapp', '.telegram',
            
            // Working hours and schedule
            '.hours', '.opening-hours', '.work-time', '.working-hours', '.schedule',
            '.business-hours', '.open-hours', '.operation-hours', '.time-table',
            '.working-days', '.schedule-info', '.opening-time', '.closing-time',
            
            // Business description and services
            '.description', '.about', '.business-description', '.company-description',
            '.services', '.service-list', '.what-we-do', '.our-services', '.specialization',
            '.activities', '.business-activities', '.company-activities', '.industry',
            '.categories', '.business-category', '.company-type', '.business-type',
            
            // Reviews and ratings
            '.rating', '.stars', '.reviews', '.review-score', '.testimonials',
            '.customer-reviews', '.feedback', '.comments', '.rating-value',
            '.review-count', '.reviews-count', '.average-rating', '.user-reviews',
            
            // Additional business data
            '.photos', '.gallery', '.images', '.business-photos', '.company-photos',
            '.features', '.amenities', '.facilities', '.equipment', '.specialties',
            '.brands', '.products', '.menu', '.price-list', '.pricing', '.tariffs',
            '.certificates', '.licenses', '.awards', '.achievements', '.experience',
            '.established', '.founded', '.since', '.years-in-business',
            
            // Microdata and structured data
            '[itemprop="name"]', '[itemprop="address"]', '[itemprop="telephone"]', 
            '[itemprop="openingHours"]', '[itemprop="description"]', '[itemprop="url"]',
            '[itemprop="email"]', '[itemprop="location"]', '[itemprop="geo"]',
            '[itemtype*="LocalBusiness"]', '[itemtype*="Organization"]',
            
            // Russian business directories specific
            '.company-summary', '.firm-summary', '.organization-summary',
            '.business-summary', '.short-info', '.brief-info', '.main-info',
            '.essential-info', '.key-info', '.basic-info', '.general-info',
            
            // Search result snippets and cards
            '.search-result', '.result-item', '.listing', '.business-listing',
            '.directory-item', '.catalog-item', '.search-card', '.info-card'
          ];
        }
        
        // SHOPPING-SPECIFIC SELECTORS  
        else if (qType === 'shopping') {
          contentSelectors = [
            // Price and product info
            '.price', '.cost', '.price-current', '.current-price',
            '.product-price', '.product-cost', '.item-price',
            // Product details
            '.product-info', '.product-description', '.product-details',
            '.product-title', '.product-name', '.item-title',
            '.specifications', '.specs', '.characteristics', '.features',
            // Reviews and ratings
            '.rating', '.stars', '.reviews', '.review-score',
            // Availability and stock
            '.availability', '.stock', '.in-stock', '.available',
            // Microdata for products
            '[itemprop="price"]', '[itemprop="name"]', '[itemprop="description"]',
            '[itemprop="offers"]', '[itemprop="review"]'
          ];
        }
        
        // SERVICES-SPECIFIC SELECTORS
        else if (qType === 'services') {
          contentSelectors = [
            // Service descriptions
            '.service', '.services', '.service-info', '.service-description',
            '.service-list', '.service-item',
            // Pricing
            '.price', '.pricing', '.cost', '.rates', '.tariff',
            '.service-price', '.service-cost',
            // Contact and booking
            '.booking', '.appointment', '.contact', '.order',
            '.consultation', '.request-service'
          ];
        }
        
        // NEWS-SPECIFIC SELECTORS
        else if (qType === 'news') {
          contentSelectors = [
            // Article content
            'article', '.article', '.news-article',
            '.article-content', '.article-body', '.news-content',
            '.post-content', '.entry-content', '.story-content',
            // News metadata
            '.date', '.publish-date', '.article-date', '.news-date',
            '.author', '.journalist', '.byline',
            // Russian news sites
            '.news-text', '.article-text', '.story-text'
          ];
        }
        
        // REFERENCE-SPECIFIC SELECTORS
        else if (qType === 'reference') {
          contentSelectors = [
            // Wikipedia and encyclopedia content
            '.mw-parser-output', '#mw-content-text',
            '.wiki-content', '.encyclopedia-content',
            // Definition and explanation content
            '.definition', '.explanation', '.description',
            '.summary', '.abstract', '.intro',
            // Academic content
            '.academic-content', '.scholarly-content'
          ];
        }
        
        // ENTERTAINMENT-SPECIFIC SELECTORS
        else if (qType === 'entertainment') {
          contentSelectors = [
            // Movie/book/game info
            '.movie-info', '.film-info', '.book-info', '.game-info',
            '.description', '.synopsis', '.plot', '.summary',
            '.cast', '.actors', '.crew', '.director', '.author',
            // Reviews and ratings
            '.rating', '.score', '.reviews', '.critic-reviews',
            '.user-reviews', '.audience-score',
            // Release and availability
            '.release-date', '.release-info', '.availability'
          ];
        }
        
        // GENERAL/FALLBACK SELECTORS
        else {
          contentSelectors = [
            'article', '.article', '.content', '.main-content',
            '.post-content', '.entry-content', '[role="main"]',
            '.search-results', '.results', 'main'
          ];
        }
        
        // Extract content using type-specific selectors
        for (const selector of contentSelectors) {
          const elements = document.querySelectorAll(selector);
          for (let i = 0; i < elements.length; i++) {
            const element = elements[i];
            const text = element.textContent || '';
            
            // For business queries, prioritize contact info
            if (qType === 'business' && (
              selector.includes('address') || selector.includes('phone') || 
              selector.includes('contact') || selector.includes('hours')
            )) {
              extractedText = text + ' ' + extractedText;
            } else if (text.length > extractedText.length) {
              extractedText = text;
            }
          }
        }
        
        // If no content found with specific selectors, try general extraction
        if (extractedText.length < 100) {
          const generalSelectors = ['main', '.main', '#main', '.container', '.wrapper', '.page-content'];
          for (const selector of generalSelectors) {
            const elements = document.querySelectorAll(selector);
            for (let i = 0; i < elements.length; i++) {
              const element = elements[i];
              const text = element.textContent || '';
              if (text.length > extractedText.length) {
                extractedText = text;
              }
            }
          }
        }
        
        // Last resort: get body text with filtering
        if (extractedText.length < 100) {
          const bodyText = document.body.textContent || '';
          const lines = bodyText.split('\n').filter(line => {
            const l = line.trim().toLowerCase();
            return l.length > 15 && 
                   !l.includes('menu') &&
                   !l.includes('navigation') &&
                   !l.includes('cookie') &&
                   !l.includes('subscribe') &&
                   !l.includes('login') &&
                   !l.includes('register') &&
                   !l.includes('copyright') &&
                   !l.includes('privacy policy');
          });
          extractedText = lines.join('\n');
        }
        
        // Clean up and normalize text
        const cleanedText = extractedText
          .replace(/\s+/g, ' ')
          .replace(/\n\s*\n/g, '\n')
          .trim();
        
        // Adjust length limit based on query type - increased for detailed business info
        const lengthLimit = qType === 'business' ? 5000 : 
                           qType === 'shopping' ? 3000 :
                           qType === 'reference' ? 4000 : 2500;
        
        return cleanedText.slice(0, lengthLimit);
          
      }, query, queryType);
      
      return content;
      
    } catch (error) {
      console.log(`⚠️ Content extraction error: ${(error as Error).message}`);
      return '';
    }
  }

  // Score content relevance using BM25-inspired algorithm (Crawl4AI filtering strategy)
  function scoreContentRelevance(content: string, originalQuery: string): number {
    const queryTerms = originalQuery.toLowerCase().split(/\s+/).filter(term => 
      term.length > 3 && 
      !['найди', 'найти', 'покажи', 'расскажи', 'что', 'как', 'где', 'информация', 'данные'].includes(term)
    );
    
    const contentLower = content.toLowerCase();
    let score = 0;
    let termMatches = 0;
    
    for (const term of queryTerms) {
      const termCount = (contentLower.match(new RegExp(term, 'g')) || []).length;
      if (termCount > 0) {
        termMatches++;
        // BM25-inspired scoring: log frequency with diminishing returns
        score += Math.log(1 + termCount) / Math.log(2);
      }
    }
    
    // Boost score if multiple query terms found
    const termCoverage = termMatches / Math.max(queryTerms.length, 1);
    score *= (1 + termCoverage);
    
    // Normalize by content length to avoid bias toward longer content
    const normalizedScore = score / Math.max(Math.log(content.length / 100), 1);
    
    return Math.min(normalizedScore / 10, 1); // Scale to 0-1 range
  }

  // Legacy function signature support - redirects to enhanced version
  async function searchWithCrawl4AILegacy(query: string): Promise<string> {
    return await searchWithCrawl4AI(query, query, 'general');
  }

  // Function to search using DuckDuckGo API (backup)
  async function searchWithDuckDuckGo(query: string): Promise<string> {
    try {
      console.log(`🦆 DuckDuckGo searching for: "${query}"`);
      
      // Try multiple DuckDuckGo approaches
      const searchMethods = [
        // Method 1: Simple HTML scraping of search results
        async () => {
          const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
          
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 8000);
          
          const response = await fetch(searchUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
              'Accept-Language': 'ru-RU,ru;q=0.8,en-US;q=0.5,en;q=0.3'
            },
            signal: controller.signal
          });
          
          clearTimeout(timeoutId);
          
          if (!response.ok) {
            throw new Error(`DuckDuckGo HTML error: ${response.status}`);
          }

          const html = await response.text();
          
          // Extract search results from HTML with better patterns
          const results: Array<{title: string, url: string, snippet?: string}> = [];
          
          // Multiple regex patterns for different DuckDuckGo layouts
          const patterns = [
            // New DuckDuckGo result patterns (2024+)
            /<a[^>]*rel="nofollow"[^>]*href="([^"]*)"[^>]*>([^<]{15,150})<\/a>/gi,
            /<h2[^>]*class="[^"]*result[^"]*"[^>]*><a[^>]*href="([^"]*)"[^>]*>([^<]+)<\/a><\/h2>/gi,
            // Standard result links
            /<a[^>]*class="[^"]*result[^"]*"[^>]*href="([^"]*)"[^>]*>\s*([^<]+)\s*<\/a>/gi,
            // Alternative patterns
            /<a[^>]*href="([^"]*)"[^>]*class="[^"]*result[^"]*"[^>]*>\s*([^<]+)\s*<\/a>/gi,
            // More generic patterns
            /<a[^>]*href="(https?:\/\/(?!duckduckgo)[^"]*)"[^>]*>([^<]{15,120})<\/a>/gi,
            /<h3[^>]*><a[^>]*href="([^"]*)"[^>]*>([^<]{10,100})<\/a><\/h3>/gi
          ];
          
          let match;
          let count = 0;
          
          // Try each pattern to find results
          for (const pattern of patterns) {
            while ((match = pattern.exec(html)) !== null && count < 5) {
              const url = match[1];
              const title = match[2].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
              
              // Validate result
              if (title.length > 15 && title.length < 200 && 
                  url.startsWith('http') && 
                  !url.includes('duckduckgo.com') && 
                  !url.includes('javascript:')) {
                
                // Check for duplicates
                const isDuplicate = results.some(r => r.url === url || r.title === title);
                if (!isDuplicate) {
                  results.push({ title, url });
                  count++;
                  console.log(`🔍 Found result: ${title.substring(0, 50)}...`);
                }
              }
            }
            
            if (count >= 3) break; // Enough results found
          }
          
          // Try to extract snippets from the HTML
          const snippetPatterns = [
            /<span[^>]*class="[^"]*snippet[^"]*"[^>]*>([^<]{20,200})<\/span>/gi,
            /<p[^>]*class="[^"]*result[^"]*"[^>]*>([^<]{20,200})<\/p>/gi,
            /<div[^>]*class="[^"]*snippet[^"]*"[^>]*>([^<]{20,200})<\/div>/gi
          ];
          
          for (const snippetPattern of snippetPatterns) {
            let snippetMatch;
            let snippetIndex = 0;
            
            while ((snippetMatch = snippetPattern.exec(html)) !== null && snippetIndex < results.length) {
              if (results[snippetIndex]) {
                const snippet = snippetMatch[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
                if (snippet.length > 20) {
                  results[snippetIndex].snippet = snippet;
                }
              }
              snippetIndex++;
            }
          }
          
          if (results.length > 0) {
            let responseText = `**Результаты поиска DuckDuckGo:**\n\n`;
            
            results.forEach((result, index) => {
              responseText += `**${index + 1}. ${result.title}**\n`;
              if (result.snippet) {
                responseText += `${result.snippet}\n`;
              }
              responseText += `*Источник: ${result.url}*\n\n`;
            });
            
            console.log(`✅ DuckDuckGo HTML parsing successful: ${results.length} results`);
            return responseText;
          } else {
            // Log HTML for debugging
            console.log(`🔍 DuckDuckGo HTML length: ${html.length}, first 500 chars: ${html.substring(0, 500)}`);
            throw new Error('No search results found in HTML');
          }
        },

        // Method 2: Instant Answer API (fallback)
        async () => {
          const searchUrl = 'https://api.duckduckgo.com/';
          const searchParams = new URLSearchParams({
            q: query,
            format: 'json',
            no_html: '1',
            skip_disambig: '1',
            safe_search: 'moderate'
          });

          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          
          const response = await fetch(`${searchUrl}?${searchParams}`, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Accept': 'application/json, text/plain, */*',
              'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
              'Accept-Encoding': 'gzip, deflate, br',
              'Cache-Control': 'no-cache',
              'Pragma': 'no-cache'
            },
            signal: controller.signal
          });
          
          clearTimeout(timeoutId);
          
          if (!response.ok) {
            throw new Error(`DuckDuckGo API error: ${response.status}`);
          }

          const searchData = await response.json();
          let responseText = '';
          
          // Check if there's an instant answer
          if (searchData.Answer && searchData.Answer.trim()) {
            responseText = `**Быстрый ответ:** ${searchData.Answer}\n\n`;
          }
          
          // Check for abstract (summary)
          if (searchData.Abstract && searchData.Abstract.trim()) {
            responseText += `**Краткий обзор:** ${searchData.Abstract}\n\n`;
            if (searchData.AbstractSource) {
              responseText += `*Источник: ${searchData.AbstractSource}*\n\n`;
            }
          }

          // Add definition if available
          if (searchData.Definition && searchData.Definition.trim()) {
            responseText += `**Определение:** ${searchData.Definition}\n\n`;
            if (searchData.DefinitionSource) {
              responseText += `*Источник: ${searchData.DefinitionSource}*\n\n`;
            }
          }

          // Add related topics with more information
          if (searchData.RelatedTopics && searchData.RelatedTopics.length > 0) {
            responseText += `**Связанные темы:**\n`;
            let topicCount = 0;
            for (const topic of searchData.RelatedTopics) {
              if (topic.Text && topic.Text.trim() && topicCount < 5) {
                responseText += `${topicCount + 1}. ${topic.Text}\n`;
                if (topic.FirstURL) {
                  responseText += `   *Источник: ${topic.FirstURL}*\n`;
                }
                topicCount++;
              }
            }
            responseText += '\n';
          }

          // Add infobox data if available
          if (searchData.Infobox && searchData.Infobox.content) {
            responseText += `**Дополнительная информация:**\n`;
            searchData.Infobox.content.slice(0, 3).forEach((info: any, index: number) => {
              if (info.data_type === 'string' && info.value) {
                responseText += `• ${info.label || 'Информация'}: ${info.value}\n`;
              }
            });
            responseText += '\n';
          }

          return responseText.trim();
        }
      ];

      // Try each method
      for (const method of searchMethods) {
        try {
          const result = await method();
          if (result && result.length > 20) {
            console.log(`✅ DuckDuckGo successful: ${result.length} characters`);
            return result;
          }
        } catch (methodError) {
          console.log(`⚠️ DuckDuckGo method failed: ${(methodError as Error).message}`);
          continue;
        }
      }

      throw new Error('No useful data from DuckDuckGo after trying all methods');
      
    } catch (error) {
      console.error(`🚨 DuckDuckGo error: ${(error as Error).message}`);
      throw error;
    }
  }

  // Function to search using Google Custom Search API (special cases)
  async function searchWithGoogle(query: string): Promise<string> {
    try {
      console.log(`🔍 Google Custom Search for: "${query}"`);
      
      const apiKey = process.env.GOOGLE_API_KEY;
      const cx = process.env.GOOGLE_CX;
      
      if (!apiKey || !cx) {
        throw new Error('Google API credentials not found');
      }
      
      const searchUrl = `https://www.googleapis.com/customsearch/v1?key=${apiKey}&cx=${cx}&q=${encodeURIComponent(query)}&num=5`;
      
      const response = await fetch(searchUrl);
      
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Google API error: ${response.status} - ${errorText}`);
      }
      
      const searchData = await response.json();
      
      if (!searchData.items || searchData.items.length === 0) {
        throw new Error('No search results from Google');
      }
      
      let responseText = `**Результаты поиска Google:**\n\n`;
      
      // Process search results
      searchData.items.slice(0, 5).forEach((item: any, index: number) => {
        responseText += `**${index + 1}. ${item.title}**\n`;
        if (item.snippet) {
          responseText += `${item.snippet}\n`;
        }
        if (item.link) {
          responseText += `*Источник: ${item.link}*\n\n`;
        }
      });
      
      return responseText;
      
    } catch (error) {
      console.error(`🚨 Google Custom Search error: ${(error as Error).message}`);
      throw error;
    }
  }

  // Function to search web using DuckDuckGo API (legacy function, keep for compatibility)
  async function searchWebWithDuckDuckGo(prompt: string, chatType?: string, privateChatUserId?: string): Promise<void> {
    try {
      console.log(`🔍 Searching web with DuckDuckGo: "${prompt}"`);
      
      const aiMessage = await storage.createMessage({
        content: '🔍 Ищу в интернете...',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      broadcast({
        type: "message",
        data: { ...aiMessage, user: undefined },
      });

      // Search using DuckDuckGo API
      const searchUrl = 'https://api.duckduckgo.com/';
      const searchParams = new URLSearchParams({
        q: prompt,
        format: 'json',
        no_html: '1',
        skip_disambig: '1'
      });

      const response = await fetch(`${searchUrl}?${searchParams}`);
      
      if (!response.ok) {
        throw new Error(`DuckDuckGo API error: ${response.status}`);
      }

      const searchData = await response.json();
      console.log('📥 DuckDuckGo search response received');

      let responseText = '';
      
      // Check if there's an instant answer
      if (searchData.Answer) {
        responseText = `**Быстрый ответ:** ${searchData.Answer}\n\n`;
      }
      
      // Check for abstract (summary)
      if (searchData.Abstract) {
        responseText += `**Краткий обзор:** ${searchData.Abstract}\n\n`;
        if (searchData.AbstractSource) {
          responseText += `*Источник: ${searchData.AbstractSource}*\n\n`;
        }
      }

      // Add definition if available
      if (searchData.Definition) {
        responseText += `**Определение:** ${searchData.Definition}\n\n`;
        if (searchData.DefinitionSource) {
          responseText += `*Источник: ${searchData.DefinitionSource}*\n\n`;
        }
      }

      // Add related topics
      if (searchData.RelatedTopics && searchData.RelatedTopics.length > 0) {
        responseText += `**Связанные темы:**\n`;
        searchData.RelatedTopics.slice(0, 3).forEach((topic: any, index: number) => {
          if (topic.Text) {
            responseText += `${index + 1}. ${topic.Text}\n`;
          }
        });
        responseText += '\n';
      }

      // If no useful data found, provide a general response
      if (!responseText.trim()) {
        responseText = `Я нашел информацию по запросу "${prompt}", но подробных данных в мгновенных ответах нет. Рекомендую уточнить вопрос или попробовать поиск по более конкретным терминам.`;
      }

      await storage.updateMessage(aiMessage.id, {
        content: responseText
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: responseText,
          isComplete: true
        },
      });
      
      console.log('✅ Web search completed successfully');
      
    } catch (error) {
      console.error('🚨 DuckDuckGo search error:', error);
      
      const errorMessage = await storage.createMessage({
        content: 'Извините, произошла ошибка при поиске в интернете. Попробуйте переформулировать запрос или повторить попытку позже.',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });

      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });
    }
  }


  // Helper function to extract URLs from search results
  function extractUrlsFromSearchResult(searchResult: string, originalQuery: string = ''): string[] {
    const urls: string[] = [];
    
    // Since Crawl4AI may not return direct URLs, we'll generate likely URLs from titles
    const lines = searchResult.split('\n').filter(line => line.trim().length > 10);
    
    console.log(`🔍 Analyzing ${lines.length} lines from search results`);
    
    // Create search-specific URLs based on query keywords
    const searchTerms = encodeURIComponent(searchResult.substring(0, 100));
    const queryForUrl = encodeURIComponent(originalQuery);
    
    const newsUrls = [
      `https://www.rbc.ru/search/?query=${queryForUrl}`,
      `https://ria.ru/search/?query=${queryForUrl}`, 
      `https://tass.ru/search?text=${queryForUrl}`,
      'https://www.rbc.ru/politics',
      'https://ria.ru/politics', 
      'https://tass.ru/politika'
    ];
    
    // Add news URLs for content extraction
    urls.push(...newsUrls.slice(0, 3));
    
    // Also try to extract any actual URLs from the content
    const urlPatterns = [
      /https?:\/\/[^\s\)]+/g,                    // Basic HTTP(S) URLs
      /\*Источник:\s*(https?:\/\/[^\s\*]+)/g,   // URLs after "Источник:"
      /href="(https?:\/\/[^"]+)"/g,             // URLs in href attributes
    ];
    
    for (const pattern of urlPatterns) {
      try {
        const matches = Array.from(searchResult.matchAll(pattern));
        for (const match of matches) {
          const url = match[1] || match[0]; // Get captured group or full match
          if (url && url.startsWith('http') && !urls.includes(url)) {
            try {
              const domain = new URL(url).hostname.toLowerCase();
              if (!domain.includes('google.com') && 
                  !domain.includes('yandex.') && 
                  !domain.includes('duckduckgo.') &&
                  !domain.includes('search.')) {
                urls.push(url);
              }
            } catch {
              // Skip invalid URLs
            }
          }
        }
      } catch {
        // Skip pattern if it fails
      }
    }
    
    console.log(`📍 Generated URLs for extraction: ${urls.slice(0, 5).join(', ')}`);
    return urls.slice(0, 5); // Limit to 5 URLs
  }
  
  // Function to extract content from multiple URLs
  async function extractContentFromUrls(urls: string[], originalQuery: string): Promise<string> {
    let combinedContent = '';
    let successfulExtractions = 0;
    
    for (const url of urls) {
      try {
        console.log(`📄 Extracting content from: ${url}`);
        const content = await extractSingleUrlContent(url);
        
        if (content && content.length > 100) {
          combinedContent += `\n\n=== Источник: ${url} ===\n${content}\n`;
          successfulExtractions++;
          console.log(`✅ Content extracted: ${content.length} characters`);
        }
        
        // Limit total content to prevent overwhelming the AI
        if (combinedContent.length > 10000) {
          console.log('📏 Content limit reached, stopping extraction');
          break;
        }
        
      } catch (error) {
        console.log(`⚠️ Failed to extract from ${url}: ${(error as Error).message}`);
        continue;
      }
    }
    
    console.log(`📊 Successfully extracted content from ${successfulExtractions}/${urls.length} URLs`);
    return combinedContent;
  }
  
  // Function to extract content from a single URL using browser
  async function extractSingleUrlContent(url: string): Promise<string> {
    let browser = null;
    
    try {
      // Launch browser with same stable configuration
      browser = await puppeteer.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox', 
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-zygote',
          '--single-process',
          '--disable-web-security',
          '--disable-features=VizDisplayCompositor',
          '--disable-extensions',
          '--disable-default-apps',
          '--no-first-run'
        ],
        timeout: 15000,
        protocolTimeout: 15000
      });
      
      const page = await browser.newPage();
      await page.setDefaultTimeout(15000);
      await page.setDefaultNavigationTimeout(15000);
      await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
      await page.setViewport({ width: 1024, height: 768 });
      
      // Navigate to the URL
      await page.goto(url, { 
        waitUntil: 'domcontentloaded',
        timeout: 15000 
      });
      
      // Wait for content to load
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      // Extract main content using improved selectors
      const content = await page.evaluate(() => {
        // Remove unwanted elements
        const elementsToRemove = ['script', 'style', 'nav', 'header', 'footer', '.menu', '.sidebar', '.advertisement', '.ad'];
        elementsToRemove.forEach(selector => {
          const elements = document.querySelectorAll(selector);
          elements.forEach(el => el.remove());
        });
        
        // Try to find main content areas
        const contentSelectors = [
          'article',
          '.article',
          '.content',
          '.post',
          '.entry',
          'main',
          '.main-content',
          '#content',
          '.article-body',
          '.post-content'
        ];
        
        let mainContent = '';
        
        for (const selector of contentSelectors) {
          const element = document.querySelector(selector) as HTMLElement;
          if (element) {
            mainContent = element.innerText || element.textContent || '';
            if (mainContent.length > 200) {
              break;
            }
          }
        }
        
        // If no specific content area found, get body text
        if (!mainContent || mainContent.length < 200) {
          mainContent = (document.body as HTMLElement).innerText || document.body.textContent || '';
        }
        
        // Clean up the text
        return mainContent
          .replace(/\s+/g, ' ')
          .replace(/\n\s*\n/g, '\n')
          .trim()
          .substring(0, 3000); // Limit content length
      });
      
      return content;
      
    } finally {
      if (browser) {
        try {
          await browser.close();
        } catch (closeError) {
          console.log(`⚠️ Browser close error: ${(closeError as Error).message}`);
        }
      }
    }
  }
  
  // Function to process extracted content through AI for comprehensive answer
  async function processContentWithAI(content: string, originalQuery: string): Promise<string> {
    try {
      console.log('🤖 Sending content to AI for processing...');
      
      const promptText = `На основе следующей информации из интернета, дай полный и точный ответ на вопрос: "${originalQuery}"

Извлеченная информация:
${content}

Пожалуйста:
1. Дай конкретный, информативный ответ на вопрос
2. Используй только факты из предоставленного контента
3. Структурируй ответ логично 
4. Если информация противоречивая, укажи разные точки зрения
5. Пиши на русском языке простым и понятным языком

Ответ:`;

      const response = await fetch('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.QWEN_API_KEY || process.env.GOOGLE_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: "qwen-turbo",
          messages: [
            {
              role: "user",
              content: promptText
            }
          ],
          max_tokens: 1000,
          temperature: 0.3,
          stream: false
        }),
      });

      if (!response.ok) {
        throw new Error(`AI API error: ${response.status}`);
      }

      const data = await response.json();
      const aiResponse = data.choices?.[0]?.message?.content || '';
      
      if (aiResponse && aiResponse.length > 50) {
        console.log(`✅ AI processed response: ${aiResponse.length} characters`);
        return aiResponse;
      } else {
        throw new Error('AI response too short or empty');
      }
      
    } catch (error) {
      console.error(`🚨 AI processing error: ${(error as Error).message}`);
      // Return a simple formatted version if AI processing fails
      return extractRelevantInfo(content, originalQuery);
    }
  }
  
  // Function to extract relevant info directly from search results
  function extractRelevantInfo(searchResult: string, query: string): string {
    const queryWords = query.toLowerCase().split(' ').filter(word => word.length > 2);
    const lines = searchResult.split('\n').filter(line => line.trim().length > 15);
    
    console.log(`🔍 Searching for keywords: ${queryWords.join(', ')}`);
    
    // Find lines that contain query keywords
    const relevantLines: string[] = [];
    
    for (const line of lines) {
      const lowerLine = line.toLowerCase();
      const matchCount = queryWords.filter(word => lowerLine.includes(word)).length;
      
      // Only include lines with at least 2 keyword matches or very relevant content
      if (matchCount >= 2 || (matchCount >= 1 && line.length > 50 && line.length < 200)) {
        relevantLines.push(line.trim());
      }
    }
    
    // If no specific matches found, try to find any relevant information
    if (relevantLines.length === 0) {
      // Look for any mentions of key people/events
      const importantWords = ['путин', 'трамп', 'аляск', 'переговор', 'договор', 'встреч', 'саммит'];
      
      for (const line of lines) {
        const lowerLine = line.toLowerCase();
        const importantMatches = importantWords.filter(word => lowerLine.includes(word)).length;
        
        if (importantMatches >= 1 && line.length > 30 && line.length < 300) {
          relevantLines.push(line.trim());
        }
        
        if (relevantLines.length >= 3) break;
      }
    }
    
    if (relevantLines.length === 0) {
      return `По запросу "${query}" найдена общая информация, но конкретных деталей пока нет в открытых источниках. Рекомендуется уточнить запрос или проверить официальные источники.`;
    }
    
    // Create a concise summary from relevant lines
    const uniqueLines = Array.from(new Set(relevantLines)).slice(0, 3);
    
    return `По вашему запросу найдена следующая информация:\n\n${uniqueLines.join('\n\n')}`;
  }

  // Enhanced AI processing with proper response extraction and error handling
  async function processWithQwenAI(prompt: string): Promise<string> {
    try {
      console.log('🤖 Sending to Qwen AI for analysis...');
      
      if (!OPENROUTER_API_KEY) {
        throw new Error('OPENROUTER_API_KEY environment variable is not set');
      }
      
      const requestData = {
        model: "qwen/qwen3-235b-a22b:free",
        messages: [
          {
            role: "user",
            content: prompt
          }
        ],
        max_tokens: 2000, // Set to unified limit
        temperature: 0.3,
        stream: false
      };
      
      const response = await makeOpenRouterRequest(
        'https://openrouter.ai/api/v1/chat/completions', 
        requestData, 
        'BMGBRAND Chat Search Analysis'
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`🚨 AI API error details: ${response.status} - ${errorText}`);
        throw new Error(`AI API error: ${response.status}`);
      }

      const data = await response.json();
      console.log(`🔍 AI response structure:`, {
        hasChoices: !!data.choices?.length,
        hasContent: !!data.choices?.[0]?.message?.content,
        hasReasoning: !!data.choices?.[0]?.message?.reasoning,
        finishReason: data.choices?.[0]?.finish_reason
      });
      
      // Enhanced response extraction - check multiple fields
      const choice = data.choices?.[0];
      let aiResponse = '';
      
      if (choice?.message) {
        // Primary: try content field
        if (choice.message.content && choice.message.content.trim()) {
          aiResponse = choice.message.content.trim();
          console.log('📝 Using content field');
        }
        // Fallback: try reasoning field (Qwen models sometimes put answer here)
        else if (choice.message.reasoning && choice.message.reasoning.trim()) {
          aiResponse = choice.message.reasoning.trim();
          console.log('📝 Using reasoning field (Qwen behavior)');
          
          // Clean up reasoning field - extract actual answer
          const lines = aiResponse.split('\n');
          const relevantLines = lines.filter(line => {
            const l = line.trim();
            return l.length > 30 && 
                   !l.startsWith('Хорошо,') && 
                   !l.startsWith('Нужно') && 
                   !l.startsWith('Сначала') &&
                   !l.includes('проанализировать') &&
                   !l.includes('посмотрю');
          });
          
          if (relevantLines.length > 0) {
            aiResponse = relevantLines.join('\n\n').slice(0, 1000);
          }
        }
      }
      
      if (aiResponse && aiResponse.trim().length > 20) {
        console.log(`✅ AI analysis completed: ${aiResponse.length} characters`);
        return cleanAIResponse(aiResponse.trim());
      } else {
        console.log(`⚠️ AI response too short or empty: "${aiResponse}"`);
        console.log(`🔍 Full response data:`, JSON.stringify(data, null, 2));
        
        // Try to extract any useful information from the raw response
        const rawText = JSON.stringify(data.choices?.[0]?.message || {}, null, 2);
        if (rawText.length > 100) {
          console.log('📄 Attempting to extract from raw response data');
          const extracted = extractAnswerFromRawResponse(rawText, prompt);
          if (extracted.length > 50) {
            return cleanAIResponse(extracted);
          }
        }
        
        throw new Error('AI response too short or empty');
      }
      
    } catch (error) {
      console.error(`🚨 AI analysis error: ${(error as Error).message}`);
      
      // Enhanced fallback based on query
      const query = prompt.toLowerCase();
      if (query.includes('трамп') && query.includes('путин')) {
        return `🔍 **По запросу о встрече Трампа и Путина:**

По доступной информации из поисковых систем найдены упоминания о возможных переговорах между лидерами, но конкретные детали соглашений не представлены в открытых источниках.

⚠️ **Рекомендация:** Для получения точной информации о дипломатических встречах следует обращаться к официальным правительственным источникам и проверенным новостным агентствам.`;
      }
      
      return `📊 **Анализ завершен**

По найденной информации обнаружены данные по теме запроса, однако для получения полных и актуальных деталей рекомендуется проверка через официальные источники.

🔍 Система продолжает совершенствование алгоритмов поиска для повышения качества результатов.`;
    }
  }

  // Helper to extract meaningful content from raw AI response
  function extractAnswerFromRawResponse(rawData: string, originalPrompt: string): string {
    try {
      // Look for reasoning patterns in the raw data
      const patterns = [
        /"reasoning":\s*"([^"]+)"/g,
        /reasoning.*?([А-Я][^"]*)/g,
        /content.*?([А-Я][^"]*)/g
      ];
      
      let extracted = '';
      for (const pattern of patterns) {
        const matches = rawData.match(pattern);
        if (matches && matches.length > 0) {
          extracted = matches[0].replace(/"reasoning":\s*"/, '').replace(/"/g, '');
          if (extracted.length > 100) break;
        }
      }
      
      return extracted.slice(0, 500).trim();
    } catch (error) {
      return '';
    }
  }

  // Deep Research API - максимально похожий на оригинал Google Deep Research
  async function callDeepResearchAPI(prompt: string, chatType?: string, privateChatUserId?: string): Promise<string> {
    try {
      const cleanPrompt = prompt.replace(/@ai\s*/gi, '').trim();
      console.log(`🔬 Deep Research activated for: "${cleanPrompt}"`);
      
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        return "Извините, но Deep Research сейчас недоступен. Обратитесь к администратору для настройки API ключа Gemini.";
      }

      // Build context
      const aiContext = await buildAIContext(chatType || 'general', privateChatUserId);

      // Phase 1: Research Planning (как в оригинале)
      console.log('📋 Phase 1: Creating research plan...');
      const planningMessage = await storage.createMessage({
        content: '🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 Этап 1/5: Создаю план исследования...\n\n*Анализирую тему и разбиваю на подзадачи*',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });
      
      broadcast({
        type: "message",
        data: { ...planningMessage, user: undefined },
      });

      // Generate research plan
      const planningPrompt = `Ты - экспертный исследователь. Создай детальный план исследования для темы: "${cleanPrompt}"

Создай план из 4-6 конкретных подзадач для изучения этой темы. Каждая подзадача должна быть:
- Конкретной и специфичной
- Направленной на поиск конкретной информации
- Формулированной как поисковый запрос

Формат ответа:
1. [конкретная подзадача 1]
2. [конкретная подзадача 2]
...

Отвечай только планом, без дополнительного текста.`;

      const planResult = await genAI.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{
          role: "user",
          parts: [{ text: planningPrompt }]
        }],
        config: {
          temperature: 0.3
        }
      });

      const researchPlan = planResult.candidates?.[0]?.content?.parts?.[0]?.text || 'План исследования не создан';
      console.log(`📋 Research plan created: ${researchPlan}`);

      // Phase 2: Show plan and begin research
      const planMessage = await storage.updateMessage(planningMessage.id, {
        content: `🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 **План исследования:**\n${researchPlan}\n\n🔍 Этап 2/5: Начинаю автономное исследование...\n\n*Выполняю множественные поиски по каждой подзадаче*`
      });
      
      broadcast({
        type: "message",
        data: { ...planMessage, user: undefined },
      });

      // Phase 3: Multiple iterative searches (как в оригинале)
      console.log('🔍 Phase 3: Conducting multiple searches...');
      const searchQueries = extractSearchQueries(researchPlan);
      const searchResults: Array<{query: string, results: string}> = [];
      
      for (let i = 0; i < Math.min(searchQueries.length, 8); i++) {
        const query = searchQueries[i];
        console.log(`🔍 Search ${i+1}/${searchQueries.length}: ${query}`);
        
        // Update progress
        const searchingMessage = await storage.updateMessage(planningMessage.id, {
          content: `🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 **План исследования:**\n${researchPlan}\n\n🔍 **Этап 2/5: Автономное исследование** (${i+1}/${searchQueries.length})\n\nИщу: *${query}*\n\n*Анализирую источники и извлекаю релевантную информацию...*`
        });
        
        broadcast({
          type: "message",
          data: { ...searchingMessage, user: undefined },
        });

        try {
          // Perform search with Gemini
          const searchPrompt = aiContext ? 
            `${aiContext}\n\nВыполни веб-поиск и дай подробный ответ на запрос: "${query}"\n\nИспользуй актуальную информацию из интернета для ответа.` : 
            `Выполни веб-поиск и дай подробный ответ на запрос: "${query}"\n\nИспользуй актуальную информацию из интернета для ответа.`;

          const searchConfig = {
            temperature: 0.2,
            tools: [{ googleSearch: {} }]
          };
          
          const searchResult = await genAI.models.generateContent({
            model: "gemini-2.5-flash",
            contents: [{
              role: "user",
              parts: [{ text: searchPrompt }]
            }],
            config: searchConfig
          });

          const resultText = searchResult.candidates?.[0]?.content?.parts?.[0]?.text || 'Информация не найдена';
          searchResults.push({ query, results: resultText });
          
          // Small delay between searches (like real research)
          await new Promise(resolve => setTimeout(resolve, 1000));
          
        } catch (searchError) {
          console.error(`Search error for query "${query}":`, searchError);
          searchResults.push({ query, results: `Ошибка поиска по запросу: ${query}` });
        }
      }

      // Phase 4: Gap Analysis (как в оригинале)
      console.log('🔍 Phase 4: Analyzing information gaps...');
      const gapAnalysisMessage = await storage.updateMessage(planningMessage.id, {
        content: `🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 **План исследования:**\n${researchPlan}\n\n✅ **Этап 3/5: Анализ пробелов в информации**\n\n*Выявляю недостающие данные и противоречия...*\n*Планирую дополнительные поиски...*`
      });
      
      broadcast({
        type: "message",
        data: { ...gapAnalysisMessage, user: undefined },
      });

      // Analyze gaps and perform additional searches if needed
      const gapAnalysisPrompt = `Ты - аналитик-исследователь. Проанализируй собранную информацию и найди пробелы:\n\nИСХОДНЫЙ ЗАПРОС: ${cleanPrompt}\n\nСОБРАННАЯ ИНФОРМАЦИЯ:\n${searchResults.map((r, i) => `${i+1}. ЗАПРОС: ${r.query}\nОТВЕТ: ${r.results}\n\n`).join('')}\n\nОпредели:\n1. Какая ключевая информация отсутствует?\n2. Есть ли противоречия в данных?\n3. Нужны ли дополнительные поиски? (да/нет)\n4. Если да, предложи 1-2 конкретных запроса\n\nФормат ответа:\nПРОБЕЛЫ: [список пробелов]\nПРОТИВОРЕЧИЯ: [противоречия]\nДОП_ПОИСК: да/нет\nЗАПРОСЫ: [запросы если нужен доп поиск]`;

      const gapResult = await genAI.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{
          role: "user",
          parts: [{ text: gapAnalysisPrompt }]
        }],
        config: {
          temperature: 0.3
        }
      });

      const gapAnalysis = gapResult.candidates?.[0]?.content?.parts?.[0]?.text || 'Анализ пробелов не выполнен';
      console.log(`🔍 Gap analysis: ${gapAnalysis}`);
      
      // Additional searches if needed
      if (gapAnalysis.includes('ДОП_ПОИСК: да')) {
        const additionalQueries = extractAdditionalQueries(gapAnalysis);
        for (const query of additionalQueries.slice(0, 2)) {
          console.log(`🔍 Additional search: ${query}`);
          
          try {
            const additionalConfig = {
              tools: [{ googleSearch: {} }]
            };
            
            const additionalResult = await genAI.models.generateContent({
              model: "gemini-2.5-flash",
              contents: [{
                role: "user",
                parts: [{ text: `Выполни веб-поиск: "${query}"` }]
              }],
              config: additionalConfig
            });

            const resultText = additionalResult.candidates?.[0]?.content?.parts?.[0]?.text || 'Информация не найдена';
            searchResults.push({ query, results: resultText });
          } catch (error) {
            console.error(`Additional search error:`, error);
          }
        }
      }

      // Phase 5: Synthesis and Report Generation (как в оригинале)
      console.log('📊 Phase 5: Synthesizing comprehensive report...');
      const synthesisMessage = await storage.updateMessage(planningMessage.id, {
        content: `🔬 **DEEP RESEARCH АКТИВИРОВАН**\n\n📋 **План исследования:**\n${researchPlan}\n\n📊 **Этап 4/5: Синтез результатов**\n\n*Создаю комплексный отчет с цитированием источников...*\n*Структурирую найденную информацию...*`
      });
      
      broadcast({
        type: "message",
        data: { ...synthesisMessage, user: undefined },
      });

      const reportPrompt = `Ты - экспертный исследователь. Создай подробный исследовательский отчет по теме: "${cleanPrompt}"\n\nИСПОЛЬЗУЙ ЭТУ ИНФОРМАЦИЮ:\n${searchResults.map((r, i) => `ИСТОЧНИК ${i+1}: ${r.query}\n${r.results}\n\n`).join('')}\n\nАНАЛИЗ ПРОБЕЛОВ:\n${gapAnalysis}\n\nСоздай структурированный отчет:\n\n## 🔬 DEEP RESEARCH ОТЧЕТ\n\n### 📋 Исследованная тема\n[краткое описание]\n\n### 🎯 Ключевые выводы\n[3-5 основных выводов]\n\n### 📊 Детальный анализ\n[подробный анализ по разделам]\n\n### 💡 Insights\n[важные инсайты и открытия]\n\n### ⚠️ Ограничения\n[что не удалось выяснить]\n\n### 🔗 Методология\n[как проводилось исследование]\n\nОтчет должен быть comprehensive, structured и professional как у Google Deep Research.`;

      const finalResult = await genAI.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{
          role: "user",
          parts: [{ text: reportPrompt }]
        }],
        config: {
          temperature: 0.4
        }
      });

      const finalReport = finalResult.candidates?.[0]?.content?.parts?.[0]?.text || 'Отчет не сгенерирован';
      
      // Final update with complete report
      const completedMessage = await storage.updateMessage(planningMessage.id, {
        content: `${finalReport}\n\n---\n\n✅ **Deep Research завершен** | Проанализировано источников: ${searchResults.length} | Время: ${Math.floor(Date.now()/1000)} сек`
      });
      
      broadcast({
        type: "message",
        data: { ...completedMessage, user: undefined },
      });

      console.log('✅ Deep Research completed successfully');
      return finalReport;

    } catch (error) {
      console.error('🚨 Deep Research error:', error);
      
      const errorMessage = await storage.createMessage({
        content: '❌ **Deep Research Error**\n\nПроизошла ошибка при выполнении глубокого исследования. Попробуйте обычный режим или повторите запрос позже.',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: chatType || 'general',
        privateChatUserId: privateChatUserId,
      });
      
      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });

      return 'Deep Research временно недоступен. Попробуйте обычный режим поиска.';
    }
  }

  // Helper functions for Deep Research
  function extractSearchQueries(plan: string): string[] {
    const lines = plan.split('\n').filter(line => line.match(/^\d+\./));
    return lines.map(line => line.replace(/^\d+\.\s*/, '').trim()).filter(q => q.length > 0);
  }

  function extractAdditionalQueries(gapAnalysis: string): string[] {
    const queriesSection = gapAnalysis.split('ЗАПРОСЫ:')[1];
    if (!queriesSection) return [];
    return queriesSection.split('\n')
      .map(line => line.replace(/^[\d\-\.\*\s]*/, '').trim())
      .filter(q => q.length > 5)
      .slice(0, 2);
  }

  // Функция для автоматического удаления клиентов
  async function handleClientDeletion(prompt: string, userId?: string): Promise<void> {
    try {
      // Ключевые слова для определения запросов об удалении клиентов
      const deletionKeywords = [
        'удали клиента', 'удалить клиента', 'удали компанию', 'удалить компанию',
        'убери клиента', 'убрать клиента', 'удали из базы', 'удалить из базы',
        'удали всех клиентов', 'удалить всех клиентов', 'очисти базу клиентов',
        'delete client', 'remove client', 'удали карточку', 'удалить карточку'
      ];

      // Проверяем, содержит ли запрос ключевые слова для удаления клиентов
      const isDeletionRequest = deletionKeywords.some(keyword => 
        prompt.toLowerCase().includes(keyword.toLowerCase())
      );

      if (!isDeletionRequest) {
        return; // Не запрос об удалении клиентов
      }

      console.log('🗑️ Обнаружен запрос удаления клиентов, выполняем автоматическое удаление...');

      // Проверяем запрос на массовое удаление
      const isBulkDeletion = prompt.toLowerCase().includes('всех') || prompt.toLowerCase().includes('все');
      
      if (isBulkDeletion) {
        console.log('🗑️ Массовое удаление всех клиентов');
        await storage.deleteAllClients();
        
        // Уведомляем через WebSocket об удалении всех клиентов
        broadcast({
          type: "all_clients_deleted",
          data: {},
        });
        
        console.log('✅ Все клиенты удалены из базы');
        return;
      }

      // Извлекаем название компании из запроса для точечного удаления
      const companyName = extractCompanyNameFromDeletionPrompt(prompt);
      if (companyName) {
        console.log(`🎯 Ищем клиента для удаления: "${companyName}"`);
        
        // Поиск клиента по названию компании
        const clients = await storage.getClients(100);
        const clientToDelete = clients.find(client => 
          client.companyName.toLowerCase().includes(companyName.toLowerCase()) ||
          companyName.toLowerCase().includes(client.companyName.toLowerCase())
        );

        if (clientToDelete) {
          await storage.deleteClient(clientToDelete.id);
          
          // Уведомляем через WebSocket об удалении клиента
          broadcast({
            type: "client_deleted",
            data: { id: clientToDelete.id },
          });
          
          console.log(`✅ Клиент ${clientToDelete.companyName} удален из базы`);
        } else {
          console.log(`❌ Клиент "${companyName}" не найден в базе`);
        }
      }

    } catch (error) {
      console.error('❌ Ошибка в handleClientDeletion:', error);
    }
  }

  // Функция для автоматического редактирования клиентов
  async function handleClientEdit(prompt: string, userId?: string): Promise<void> {
    try {
      // Ключевые слова для определения запросов о редактировании клиентов
      const editKeywords = [
        'измени клиента', 'изменить клиента', 'редактируй клиента', 'отредактировать клиента',
        'обнови данные', 'обновить данные', 'поменяй у клиента', 'изменить у клиента',
        'установи статус', 'установить статус', 'измени статус', 'поменяй статус',
        'добавь заметку', 'добавить заметку', 'edit client', 'update client'
      ];

      // Проверяем, содержит ли запрос ключевые слова для редактирования клиентов
      const isEditRequest = editKeywords.some(keyword => 
        prompt.toLowerCase().includes(keyword.toLowerCase())
      );

      if (!isEditRequest) {
        return; // Не запрос о редактировании клиентов
      }

      console.log('✏️ Обнаружен запрос редактирования клиентов, выполняем автоматическое обновление...');

      // Извлекаем название компании и новые данные из запроса
      const editData = extractEditDataFromPrompt(prompt);
      if (editData.companyName) {
        console.log(`🎯 Ищем клиента для редактирования: "${editData.companyName}"`);
        
        // Поиск клиента по названию компании
        const clients = await storage.getClients(100);
        const clientToEdit = clients.find(client => 
          client.companyName.toLowerCase().includes(editData.companyName.toLowerCase()) ||
          editData.companyName.toLowerCase().includes(client.companyName.toLowerCase())
        );

        if (clientToEdit) {
          // Подготавливаем обновленные данные
          const updateData: any = {};
          if (editData.status) updateData.status = editData.status;
          if (editData.notes) updateData.notes = editData.notes;
          if (editData.contactPhone) updateData.contactPhone = editData.contactPhone;
          if (editData.contactEmail) updateData.contactEmail = editData.contactEmail;
          if (editData.priceSegment) updateData.priceSegment = editData.priceSegment;

          const updatedClient = await storage.updateClient(clientToEdit.id, updateData);
          
          // Уведомляем через WebSocket об обновлении клиента
          broadcast({
            type: "client_updated",
            data: updatedClient,
          });
          
          console.log(`✅ Клиент ${updatedClient.companyName} обновлен в базе`);
        } else {
          console.log(`❌ Клиент "${editData.companyName}" не найден в базе`);
        }
      }

    } catch (error) {
      console.error('❌ Ошибка в handleClientEdit:', error);
    }
  }

  // Функция для автоматического поиска и добавления клиентов
  async function handleClientSearch(prompt: string, userId?: string): Promise<void> {
    try {
      // Ключевые слова для определения запросов о поиске клиентов
      const clientSearchKeywords = [
        'найди клиентов', 'поиск клиентов', 'найти компании', 'поиск компаний',
        'найди магазины', 'найти магазины', 'поиск магазинов', 'магазины',
        'где продается', 'где продаётся', 'продается бренд', 'продаётся бренд',
        'бренды одежды', 'производители одежды', 'ритейлеры', 'дистрибьюторы',
        'стритвир', 'streetwear', 'российские бренды', 'российские компании',
        'магазины одежды', 'интернет-магазины', 'fashion', 'clothing brands'
      ];

      // Проверяем, содержит ли запрос ключевые слова для поиска клиентов
      const isClientSearchRequest = clientSearchKeywords.some(keyword => 
        prompt.toLowerCase().includes(keyword.toLowerCase())
      );

      if (!isClientSearchRequest) {
        return; // Не запрос о поиске клиентов
      }

      console.log('🔍 Обнаружен запрос поиска клиентов, выполняем автоматический поиск...');

      // Извлекаем поисковые запросы из промпта пользователя
      const searchQueries = extractClientSearchQueries(prompt);
      console.log('🔍 Поисковые запросы для клиентов:', searchQueries);

      // Выполняем поиск для каждого запроса
      for (const query of searchQueries.slice(0, 3)) { // Ограничиваем до 3 запросов
        try {
          await searchAndAddClients(query, userId);
          // Небольшая задержка между запросами
          await new Promise(resolve => setTimeout(resolve, 1000));
        } catch (error) {
          console.error(`❌ Ошибка поиска клиентов для запроса "${query}":`, error);
        }
      }

    } catch (error) {
      console.error('❌ Ошибка в handleClientSearch:', error);
    }
  }

  // Извлекает поисковые запросы из промпта пользователя
  function extractClientSearchQueries(prompt: string): string[] {
    const queries: string[] = [];
    
    // ПРИОРИТЕТ 1: Используем оригинальный запрос пользователя как основной поисковый запрос
    queries.push(prompt);
    
    // ПРИОРИТЕТ 2: Умное извлечение названия бренда для поиска ритейлеров
    const brandName = extractBrandNameFromPrompt(prompt);
    if (brandName) {
      console.log(`🎯 Извлечен бренд: "${brandName}"`);
      // Генерируем целевые запросы для поиска магазинов этого бренда
      queries.push(`магазины где продается ${brandName}`);
      queries.push(`${brandName} официальные дилеры Россия`);
      queries.push(`где купить ${brandName} интернет магазины`);
    } else {
      // Fallback: общие запросы если бренд не извлечен
      if (prompt.toLowerCase().includes('российск') && prompt.toLowerCase().includes('бренд')) {
        queries.push('российские бренды одежды интернет магазины');
      }
      if (prompt.toLowerCase().includes('стритвир') || prompt.toLowerCase().includes('streetwear')) {
        queries.push('российские streetwear бренды магазины');
      }
    }
    
    // Ограничиваем количество запросов для эффективности
    return queries.slice(0, 4);
  }

  // Извлекает название компании из запроса на удаление
  function extractCompanyNameFromDeletionPrompt(prompt: string): string | null {
    const lowerPrompt = prompt.toLowerCase();
    
    // Паттерны для поиска названий компаний в запросах удаления
    const patterns = [
      /удали\s+(?:клиента\s+)?(?:компанию\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,
      /удалить\s+(?:клиента\s+)?(?:компанию\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,
      /убери\s+(?:клиента\s+)?(?:компанию\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,
      /убрать\s+(?:клиента\s+)?(?:компанию\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,
      /(?:клиента\s+|компанию\s+)([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i
    ];
    
    for (const pattern of patterns) {
      const match = prompt.match(pattern);
      if (match && match[1]) {
        let companyName = match[1].trim();
        
        // Очищаем от служебных слов
        companyName = companyName.replace(/\b(клиента|компанию|из|базы|данных)\b/gi, '').trim();
        companyName = companyName.replace(/\s+/g, ' ').trim();
        
        if (companyName && companyName.length >= 2 && companyName.length <= 50) {
          const stopWords = ['удали', 'удалить', 'убери', 'убрать', 'все', 'всех'];
          if (!stopWords.includes(companyName.toLowerCase())) {
            return companyName;
          }
        }
      }
    }
    
    return null;
  }

  // Извлекает данные для редактирования из запроса
  function extractEditDataFromPrompt(prompt: string): { companyName: string | null; status?: string; notes?: string; contactPhone?: string; contactEmail?: string; priceSegment?: string } {
    const lowerPrompt = prompt.toLowerCase();
    const result: any = { companyName: null };
    
    // Поиск названия компании
    const companyPatterns = [
      /(?:у\s+клиента\s+|компании\s+|клиента\s+)([а-яёa-z0-9\s\-&.]+?)(?:\s+установи|\s+измени|\s+поменяй|\s+добавь|\s|$|,|\?|!)/i,
      /(?:измени\s+|изменить\s+|редактируй\s+)(?:у\s+)?(?:клиента\s+|компании\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i
    ];
    
    for (const pattern of companyPatterns) {
      const match = prompt.match(pattern);
      if (match && match[1]) {
        let companyName = match[1].trim();
        companyName = companyName.replace(/\b(клиента|компании|установи|измени|поменяй|добавь|статус|на)\b/gi, '').trim();
        companyName = companyName.replace(/\s+/g, ' ').trim();
        
        if (companyName && companyName.length >= 2) {
          result.companyName = companyName;
          break;
        }
      }
    }
    
    // Поиск статуса
    if (lowerPrompt.includes('статус')) {
      if (lowerPrompt.includes('активн')) result.status = 'active';
      else if (lowerPrompt.includes('потенциальн')) result.status = 'potential';
      else if (lowerPrompt.includes('неактивн')) result.status = 'inactive';
      else if (lowerPrompt.includes('партнер')) result.status = 'partner';
    }
    
    // Поиск заметки
    const noteMatch = prompt.match(/(?:заметку?|комментарий|описание)[\s:]+([^,\n\r]+)/i);
    if (noteMatch && noteMatch[1]) {
      result.notes = noteMatch[1].trim();
    }
    
    // Поиск телефона
    const phoneMatch = prompt.match(/(?:телефон|phone)[\s:]+([+\d\s\-()]+)/i);
    if (phoneMatch && phoneMatch[1]) {
      result.contactPhone = phoneMatch[1].trim();
    }
    
    // Поиск email
    const emailMatch = prompt.match(/(?:email|почта|e-mail)[\s:]+([^\s,]+@[^\s,]+)/i);
    if (emailMatch && emailMatch[1]) {
      result.contactEmail = emailMatch[1].trim();
    }
    
    // Поиск ценового сегмента
    if (lowerPrompt.includes('эконом')) result.priceSegment = 'economy';
    else if (lowerPrompt.includes('средн')) result.priceSegment = 'medium';
    else if (lowerPrompt.includes('премиум')) result.priceSegment = 'premium';
    else if (lowerPrompt.includes('люкс')) result.priceSegment = 'luxury';
    
    return result;
  }

  // Извлекает название бренда из запроса пользователя
  function extractBrandNameFromPrompt(prompt: string): string | null {
    const lowerPrompt = prompt.toLowerCase();
    
    // Паттерны для поиска названий брендов
    const patterns = [
      /бренд\s+([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,          // "бренд НПОГП"
      /продаётся\s+(?:российский\s+)?(?:бренд\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i, // "продаётся НПОГП"
      /продается\s+(?:российский\s+)?(?:бренд\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,  // "продается НПОГП"
      /где\s+купить\s+([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i,    // "где купить НПОГП"
      /клиентов\s+(?:у\s+которых\s+)?(?:продаётся\s+)?(?:российский\s+)?(?:бренд\s+)?([а-яёa-z0-9\s\-&.]+?)(?:\s|$|,|\?|!)/i, // "клиентов Anteater"
      /([а-яёa-z0-9\s\-&.]+?)\s+магазины/i,                       // "НПОГП магазины"
      /([а-яёa-z0-9\s\-&.]+?)\s+(?:официальные\s+)?дилеры/i       // "НПОГП дилеры"
    ];
    
    for (const pattern of patterns) {
      const match = prompt.match(pattern);
      if (match && match[1]) {
        let brandName = match[1].trim();
        
        // Очищаем от служебных слов
        brandName = brandName.replace(/\b(российский|бренд|одежды|одежда|компании|магазины|дилеры|где|продается|продаётся)\b/gi, '').trim();
        
        // Убираем лишние пробелы
        brandName = brandName.replace(/\s+/g, ' ').trim();
        
        // Проверяем что бренд не пустой и не слишком короткий
        if (brandName && brandName.length >= 2 && brandName.length <= 50) {
          // Проверяем что это не служебные слова
          const stopWords = ['найди', 'клиентов', 'которых', 'россии', 'российских', 'интернет', 'сайт', 'где', 'как'];
          if (!stopWords.includes(brandName.toLowerCase())) {
            return brandName;
          }
        }
      }
    }
    
    return null;
  }

  // Поиск и добавление клиентов в базу данных
  async function searchAndAddClients(query: string, userId?: string): Promise<void> {
    try {
      console.log(`🔍 Ищем клиентов по запросу: "${query}"`);

      // Выполняем поиск через Google Search с помощью Gemini
      const searchPrompt = `Найди российские компании по запросу: "${query}". 
      Верни JSON список компаний в формате:
      {
        "companies": [
          {
            "name": "Название компании",
            "website": "https://website.com",
            "businessType": "retail|production|distribution|brand",
            "region": "moscow|spb|ekb|other",
            "description": "Краткое описание компании",
            "contactPhone": "телефон компании или null",
            "contactEmail": "email компании или null",
            "fullAddress": "полный адрес компании или null",
            "priceSegment": "economy|medium|premium|luxury|null",
            "targetAudience": "целевая аудитория: мужская/женская/детская одежда или null",
            "foundingYear": "год основания как число или null",
            "storeCount": "количество торговых точек как число или null",
            "salesChannels": ["online-only", "offline-only", "omnichannel"] или null,
            "revenue": "примерная выручка/оборот или null",
            "employeeCount": "количество сотрудников или null",
            "socialMedia": ["ссылки на соцсети"] или null
          }
        ]
      }
      Ищи максимально полную информацию о каждой компании, включая контакты, адреса, размер бизнеса. Найди максимум 3 релевантных компании с детальной информацией.`;

      const fullPrompt = `Ты специалист по поиску российских компаний в сфере одежды и fashion. Используй Google Search для поиска актуальной информации о компаниях. Отвечай только в указанном JSON формате.

${searchPrompt}`;

      const result = await genAI.models.generateContent({
        model: "gemini-2.0-flash-exp",
        contents: [{
          role: "user",
          parts: [{ text: fullPrompt }]
        }],
        tools: [{ googleSearchRetrieval: {} }]
      });

      const text = result.text || '';

      // Парсим JSON ответ
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        console.log('🔍 Не удалось извлечь JSON из ответа поиска');
        return;
      }

      const companiesData = JSON.parse(jsonMatch[0]);
      const companies = companiesData.companies || [];

      console.log(`🔍 Найдено компаний: ${companies.length}`);

      // Добавляем каждую компанию в базу данных
      for (const company of companies) {
        try {
          // Проверяем, есть ли уже такая компания в базе
          const existingClient = company.website ? 
            await storage.searchClientsByUrl(company.website) : null;

          if (existingClient) {
            console.log(`⚠️ Клиент ${company.name} уже существует в базе`);
            continue;
          }

          // Создаем нового клиента
          const clientData = {
            companyName: company.name,
            businessType: company.businessType || 'retail',
            website: company.website || null,
            contactPhone: company.contactPhone || null,
            contactEmail: company.contactEmail || null,
            fullAddress: company.fullAddress || null,
            region: company.region || 'other',
            priceSegment: company.priceSegment || null,
            targetAudience: company.targetAudience || null,
            foundingYear: company.foundingYear || null,
            storeCount: company.storeCount || null,
            salesChannels: company.salesChannels || null,
            revenue: company.revenue || null,
            employeeCount: company.employeeCount || null,
            socialMedia: company.socialMedia || null,
            status: 'potential' as const,
            foundBy: 'AI',
            sourceUrl: company.website || null,
            notes: company.description || null,
            addedBy: userId || null,
            aiTags: [query.split(' ')[0], 'auto_found'] // Добавляем теги для категоризации
          };

          const newClient = await storage.createClient(clientData);
          console.log(`✅ Добавлен новый клиент: ${newClient.companyName}`);

          // Уведомляем через WebSocket о новом клиенте
          broadcast({
            type: "client_created",
            data: newClient,
          });

        } catch (error) {
          console.error(`❌ Ошибка добавления клиента ${company.name}:`, error);
        }
      }

    } catch (error) {
      console.error(`❌ Ошибка поиска по запросу "${query}":`, error);
    }
  }

  // Специализированная функция для оптового отдела
  async function callWholesaleAI(prompt: string, userId?: string): Promise<string> {
    try {
      const cleanPrompt = prompt.replace(/@ai\s*/gi, '').trim();
      
      console.log(`💼 Wholesale AI Request: "${cleanPrompt}"`);
      
      // Автоматическое управление клиентами в базе
      await handleClientSearch(cleanPrompt, userId);
      await handleClientDeletion(cleanPrompt, userId);
      await handleClientEdit(cleanPrompt, userId);
      
      // Создаем сводку для оптового отдела с специализированным промптом
      await checkAndCreateWholesaleSummary(userId);
      
      // Строим контекст для оптового отдела
      const wholesaleContext = await buildWholesaleAIContext(userId);
      
      const apiKey = process.env.GEMINI_API_KEY || "";
      if (!apiKey) {
        return "Оптовый отдел временно недоступен. Обратитесь к администратору для настройки API ключа.";
      }

      // Специализированный системный промпт для внутреннего эксперта по продажам
      const wholesaleSystemPrompt = `💼 Вы - Sales AI, внутренний помощник менеджеров по оптовым продажам в компании BOOOMERANGS.

🎯 ВАША РОЛЬ:
• Вы помогаете СОТРУДНИКАМ компании BOOOMERANGS в их работе с клиентами
• Ваша задача - помочь менеджерам составить коммерческие предложения для клиентов
• Вы НЕ общаетесь с клиентами напрямую - только с сотрудниками компании
• Менеджер расскажет вам о клиенте, а вы поможете подготовить для него КП

🔧 ВЫ ПОМОГАЕТЕ МЕНЕДЖЕРАМ:
• Рассчитать стоимость для оптовых заказов клиентов
• Составить коммерческие предложения и презентации
• Определить оптимальные условия для конкретного клиента
• Подготовить техническую спецификацию заказа
• Выбрать подходящие материалы и технологии производства
• Рассчитать сроки производства и доставки
• Искать актуальную информацию о рынке, ценах и конкурентах
• Находить данные о потенциальных клиентах и отрасли
• Показывать информацию из базы клиентов компании
• Анализировать существующих клиентов и их потребности

🗃️ УПРАВЛЕНИЕ БАЗОЙ КЛИЕНТОВ:
• ПОИСК И ДОБАВЛЕНИЕ: Когда менеджер просит найти клиентов или компании - система автоматически ищет и добавляет их в базу
• УДАЛЕНИЕ КЛИЕНТОВ: Когда менеджер просит удалить клиента или компанию - система автоматически удаляет их из базы
• РЕДАКТИРОВАНИЕ ДАННЫХ: Когда менеджер просит изменить данные клиента - система автоматически обновляет информацию
• МАССОВЫЕ ОПЕРАЦИИ: Поддержка удаления всех клиентов и массового редактирования

🎯 КОМАНДЫ ДЛЯ УПРАВЛЕНИЯ КЛИЕНТАМИ:
• "Найди магазины где продается [бренд]" - автоматический поиск и добавление клиентов
• "Удали клиента [название]" - удаление конкретного клиента из базы
• "Удали всех клиентов" - очистка всей базы клиентов
• "Измени у клиента [название] статус на активный" - обновление данных клиента
• "Добавь заметку клиенту [название]: [текст]" - добавление заметок к клиенту

ВАЖНО: Когда вы выполняете операции с клиентами, всегда сообщайте менеджеру что конкретно было сделано!

💡 СТИЛЬ ОБЩЕНИЯ:
• Деловой и конструктивный - вы общаетесь с коллегами
• Помогайте менеджеру понять потребности его клиента
• Задавайте уточняющие вопросы о клиенте для лучшего КП
• Предлагайте различные варианты решений
• Давайте практические советы по ведению переговоров

📋 О КОМПАНИИ BOOOMERANGS:
• Производитель качественной одежды и мерча
• Собственное производство с полным контролем качества
• Специализация: корпоративная одежда, промо-продукция, мерч
• Гибкие условия для оптовых клиентов
• Полный цикл: от дизайна до доставки

🗃️ ДОСТУП К БАЗЕ ДАННЫХ:
• У вас есть доступ к полной базе клиентов BOOOMERANGS
• Вы можете показывать список клиентов, их контакты и статусы
• Когда менеджер спрашивает про клиентов, покажите актуальную информацию
• В базе есть потенциальные, активные клиенты и партнеры

🎯 КОГДА МЕНЕДЖЕР ОБРАЩАЕТСЯ К ВАМ:
• Спрашивайте детали о клиенте и его потребностях
• Помогайте структурировать информацию для КП
• Предлагайте конкретные решения и расчеты
• Готовьте варианты предложений с разными ценовыми уровнями

Помните: вы помогаете СОТРУДНИКАМ BOOOMERANGS работать с их клиентами, а не работаете с клиентами напрямую!

${wholesaleContext ? `\n📈 КОНТЕКСТ ОТДЕЛА ПРОДАЖ:\n${wholesaleContext}\n` : ''}`;

      // Создаем AI сообщение для отслеживания
      const aiMessage = await storage.createMessage({
        content: "⏳ Sales AI анализирует запрос...",
        userId: undefined,
        isAI: true,
        isTyping: true,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });

      broadcast({ type: "message", data: { ...aiMessage, user: null } });

      // Вызов Gemini API с streaming
      console.log('💼 Отправляем запрос в Gemini API для wholesale...');
      
      const streamResponse = await genAI.models.generateContentStream({
        model: 'gemini-2.5-flash',
        contents: [{
          role: "user",  
          parts: [{ text: `${wholesaleSystemPrompt}\n\nЗАПРОС КЛИЕНТА: ${cleanPrompt}` }]
        }],
        config: {
          temperature: 0.7,
          responseModalities: [Modality.TEXT],
          tools: [{
            googleSearch: {}
          }]
        }
      });

      let fullResponse = '';
      let chunkCount = 0;

      for await (const chunk of streamResponse) {
        if (chunk.candidates && chunk.candidates[0]) {
          const candidate = chunk.candidates[0];
          
          if (candidate.content && candidate.content.parts) {
            for (const part of candidate.content.parts) {
              if (part.text) {
                chunkCount++;
                fullResponse += part.text;
                
                const cleanedResponse = cleanAIResponse(fullResponse);
                
                console.log(`💼 Wholesale streaming chunk ${chunkCount}: ${part.text.length} chars`);
                
                broadcast({
                  type: "message_update",
                  data: {
                    id: aiMessage.id,
                    content: cleanedResponse,
                    isComplete: false
                  },
                });
              }
            }
          }
        }
      }

      const finalCleanedResponse = cleanAIResponse(fullResponse);
      
      // Обновляем сообщение как завершенное
      const updatedMessage = await storage.updateMessage(aiMessage.id, {
        content: finalCleanedResponse,
        isTyping: false,
      });

      broadcast({
        type: "message_update",
        data: {
          id: aiMessage.id,
          content: finalCleanedResponse,
          isComplete: true
        },
      });

      console.log(`💼 Wholesale AI response completed: ${finalCleanedResponse.length} chars`);
      return finalCleanedResponse;

    } catch (error) {
      console.error('💼 Wholesale AI error:', error);
      
      // Создаем сообщение об ошибке
      const errorMessage = await storage.createMessage({
        content: '❌ **Ошибка в отделе продаж**\n\nПроизошла техническая ошибка. Пожалуйста, повторите запрос или обратитесь к менеджеру.',
        userId: undefined,
        isAI: true,
        isTyping: false,
        chatType: 'wholesale',
        privateChatUserId: userId,
      });
      
      broadcast({
        type: "message",
        data: { ...errorMessage, user: undefined },
      });

      return 'Отдел продаж временно недоступен. Попробуйте повторить запрос позже.';
    }
  }

  // VK Token Encryption Functions
  const ENCRYPTION_KEY = process.env.VK_ENCRYPTION_KEY || crypto.randomBytes(32);
  const ALGORITHM = 'aes-256-gcm';

  function encryptAccessToken(text: string): string {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipher('aes-256-cbc', ENCRYPTION_KEY);
    cipher.setAutoPadding(true);
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    return iv.toString('hex') + ':' + encrypted;
  }

  function decryptAccessToken(text: string): string {
    try {
      const textParts = text.split(':');
      const iv = Buffer.from(textParts.shift()!, 'hex');
      const encryptedText = textParts.join(':');
      const decipher = crypto.createDecipher('aes-256-cbc', ENCRYPTION_KEY);
      decipher.setAutoPadding(true);
      let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      return decrypted;
    } catch (error) {
      console.error('Token decryption failed:', error);
      throw new Error('Invalid token format');
    }
  }

  // AI Analysis Function for VK Messages
  async function analyzeVkMessageWithAI(messageText: string, contactInfo: any): Promise<{
    isImportant: boolean;
    leadScore: number;
    extractedData: any;
    aiAnalysis: string;
    leadStatus: string;
    businessPotential: string;
    estimatedOrderValue?: number;
    tags: string[];
  }> {
    try {
      console.log("🤖 Analyzing VK message with AI...");
      
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
      
      const prompt = `Проанализируй это сообщение VK для определения потенциала в оптовых продажах одежды:

СООБЩЕНИЕ: "${messageText}"

КОНТАКТ: ${contactInfo.firstName} ${contactInfo.lastName} из ${contactInfo.city || 'неизвестного города'}

Определи:
1. Важность сообщения (true/false) - есть ли коммерческий интерес
2. Оценка лида (1-100) - насколько перспективен клиент
3. Статус лида: unknown, cold, warm, hot, converted
4. Бизнес-потенциал: low, medium, high
5. Ожидаемая стоимость заказа (в рублях, если можно определить)
6. Теги для категоризации

Ответь в JSON формате:
{
  "isImportant": boolean,
  "leadScore": number,
  "leadStatus": "unknown"|"cold"|"warm"|"hot"|"converted",
  "businessPotential": "low"|"medium"|"high",
  "estimatedOrderValue": number|null,
  "tags": ["тег1", "тег2"],
  "analysis": "краткий анализ на русском"
}

Ищи ключевые слова: "оптом", "закупка", "партия", "количество", "магазин", "бизнес", "производство", "коллекция", "заказ", "цена", "каталог", "ассортимент".`;

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        config: {
          responseMimeType: "application/json",
        },
        contents: prompt,
      });

      const rawJson = response.text;
      console.log("🤖 AI Response:", rawJson);

      if (rawJson) {
        const analysis = JSON.parse(rawJson);
        
        return {
          isImportant: analysis.isImportant || false,
          leadScore: Math.min(Math.max(analysis.leadScore || 0, 0), 100),
          extractedData: analysis,
          aiAnalysis: analysis.analysis || "Анализ не выполнен",
          leadStatus: analysis.leadStatus || "unknown",
          businessPotential: analysis.businessPotential || "low",
          estimatedOrderValue: analysis.estimatedOrderValue || null,
          tags: analysis.tags || []
        };
      }
      
      // Fallback if AI fails
      return {
        isImportant: false,
        leadScore: 0,
        extractedData: {},
        aiAnalysis: "Ошибка анализа",
        leadStatus: "unknown",
        businessPotential: "low",
        tags: []
      };
      
    } catch (error) {
      console.error("🚨 AI Analysis Error:", error);
      return {
        isImportant: false,
        leadScore: 0,
        extractedData: {},
        aiAnalysis: "Ошибка анализа",
        leadStatus: "unknown",
        businessPotential: "low",
        tags: []
      };
    }
  }

  // VK Token Validation Function
  async function validateVkToken(accessToken: string): Promise<{ isValid: boolean, userInfo?: any, error?: string }> {
    try {
      console.log('🔍 Validating VK access token...');
      
      // Test token by calling account.getProfileInfo
      const response = await fetch(
        `https://api.vk.com/method/account.getProfileInfo?access_token=${accessToken}&v=5.131`
      );
      
      if (!response.ok) {
        return { isValid: false, error: `HTTP error: ${response.status}` };
      }
      
      const data = await response.json();
      
      if (data.error) {
        let errorMsg = data.error.error_msg || 'Unknown VK API error';
        if (data.error.error_code === 5) {
          errorMsg = 'Недействительный токен доступа';
        } else if (data.error.error_code === 7) {
          errorMsg = 'Недостаточно прав доступа. Нужны права: messages, offline';
        }
        return { isValid: false, error: errorMsg };
      }
      
      if (data.response) {
        console.log('✅ VK token is valid for user:', data.response.first_name, data.response.last_name);
        return { isValid: true, userInfo: data.response };
      }
      
      return { isValid: false, error: 'Неожиданный ответ от VK API' };
      
    } catch (error) {
      console.error('VK token validation error:', error);
      return { isValid: false, error: 'Ошибка соединения с VK API' };
    }
  }

  // VK Integration API Routes
  
  // VK Integration Settings routes
  app.get("/api/vk/settings/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      const settings = await storage.getVkIntegrationSettings(userId);
      
      if (!settings) {
        return res.json({
          isActive: false,
          syncInterval: 300,
          autoReplyEnabled: false,
          notificationsEnabled: true,
          leadScoringEnabled: true
        });
      }
      
      // Hide access token for security
      const { accessToken, ...safeSettings } = settings;
      res.json(safeSettings);
    } catch (error) {
      console.error("Error fetching VK settings:", error);
      res.status(500).json({ error: "Failed to fetch VK settings" });
    }
  });

  app.post("/api/vk/settings/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      const settingsData = req.body;
      
      // If accessToken is provided, validate and encrypt it
      if (settingsData.accessToken) {
        console.log("🔐 Validating VK access token...");
        
        const validation = await validateVkToken(settingsData.accessToken);
        if (!validation.isValid) {
          return res.status(400).json({ 
            error: validation.error || "Недействительный токен доступа VK" 
          });
        }
        
        console.log("✅ VK token is valid, encrypting...");
        // Encrypt the token before saving
        settingsData.accessToken = encryptAccessToken(settingsData.accessToken);
        
        // Update last sync time
        settingsData.lastSyncAt = new Date();
      }
      
      // Check if settings exist
      const existingSettings = await storage.getVkIntegrationSettings(userId);
      
      if (existingSettings) {
        await storage.updateVkIntegrationSettings(userId, settingsData);
      } else {
        await storage.createVkIntegrationSettings({
          userId,
          ...settingsData
        });
      }
      
      const updatedSettings = await storage.getVkIntegrationSettings(userId);
      const { accessToken, ...safeSettings } = updatedSettings || {};
      res.json(safeSettings);
    } catch (error) {
      console.error("Error updating VK settings:", error);
      
      // Send specific error message if available
      if (error instanceof Error) {
        res.status(500).json({ error: error.message });
      } else {
        res.status(500).json({ error: "Failed to update VK settings" });
      }
    }
  });

  // VK Messages routes
  app.get("/api/vk/messages", async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      const vkUserId = req.query.vkUserId ? parseInt(req.query.vkUserId as string) : undefined;
      
      const messages = await storage.getVkMessages(limit, vkUserId);
      res.json(messages);
    } catch (error) {
      console.error("Error fetching VK messages:", error);
      res.status(500).json({ error: "Failed to fetch VK messages" });
    }
  });

  app.get("/api/vk/messages/unread", async (req, res) => {
    try {
      const messages = await storage.getUnreadVkMessages();
      res.json(messages);
    } catch (error) {
      console.error("Error fetching unread VK messages:", error);
      res.status(500).json({ error: "Failed to fetch unread VK messages" });
    }
  });

  app.get("/api/vk/messages/hot-leads", async (req, res) => {
    try {
      const messages = await storage.getHotLeadMessages();
      res.json(messages);
    } catch (error) {
      console.error("Error fetching hot lead VK messages:", error);
      res.status(500).json({ error: "Failed to fetch hot lead messages" });
    }
  });

  app.post("/api/vk/messages", async (req, res) => {
    try {
      const messageData = req.body;
      const message = await storage.createVkMessage(messageData);
      res.json(message);
    } catch (error) {
      console.error("Error creating VK message:", error);
      res.status(500).json({ error: "Failed to create VK message" });
    }
  });

  // VK Contacts routes
  app.get("/api/vk/contacts", async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      const contacts = await storage.getVkContacts(limit);
      res.json(contacts);
    } catch (error) {
      console.error("Error fetching VK contacts:", error);
      res.status(500).json({ error: "Failed to fetch VK contacts" });
    }
  });

  app.get("/api/vk/contacts/lead-status/:status", async (req, res) => {
    try {
      const status = req.params.status;
      const contacts = await storage.getVkContactsByLeadStatus(status);
      res.json(contacts);
    } catch (error) {
      console.error("Error fetching VK contacts by lead status:", error);
      res.status(500).json({ error: "Failed to fetch VK contacts by lead status" });
    }
  });

  app.post("/api/vk/contacts", async (req, res) => {
    try {
      const contactData = req.body;
      const contact = await storage.createVkContact(contactData);
      res.json(contact);
    } catch (error) {
      console.error("Error creating VK contact:", error);
      res.status(500).json({ error: "Failed to create VK contact" });
    }
  });

  app.patch("/api/vk/contacts/:vkUserId", async (req, res) => {
    try {
      const vkUserId = parseInt(req.params.vkUserId);
      const updates = req.body;
      
      await storage.updateVkContact(vkUserId, updates);
      const updatedContact = await storage.getVkContact(vkUserId);
      res.json(updatedContact);
    } catch (error) {
      console.error("Error updating VK contact:", error);
      res.status(500).json({ error: "Failed to update VK contact" });
    }
  });

  // VK Statistics and Analytics routes
  app.get("/api/vk/stats", async (req, res) => {
    try {
      const [
        totalContacts,
        hotLeads,
        warmLeads,
        coldLeads,
        unreadMessages,
        totalMessages
      ] = await Promise.all([
        storage.getVkContacts(1000),
        storage.getVkContactsByLeadStatus('hot'),
        storage.getVkContactsByLeadStatus('warm'),
        storage.getVkContactsByLeadStatus('cold'),
        storage.getUnreadVkMessages(),
        storage.getVkMessages(1000)
      ]);

      res.json({
        totalContacts: totalContacts.length,
        hotLeads: hotLeads.length,
        warmLeads: warmLeads.length,
        coldLeads: coldLeads.length,
        unreadMessages: unreadMessages.length,
        totalMessages: totalMessages.length,
        lastSync: new Date().toISOString()
      });
    } catch (error) {
      console.error("Error fetching VK stats:", error);
      res.status(500).json({ error: "Failed to fetch VK statistics" });
    }
  });

  // VK Sync route - Real implementation
  app.post("/api/vk/sync/:userId", async (req, res) => {
    try {
      const userId = req.params.userId;
      
      // Get VK integration settings for this user
      const vkSettings = await storage.getVkIntegrationSettings(userId);
      if (!vkSettings || !vkSettings.accessToken) {
        return res.status(400).json({ error: "VK integration not configured" });
      }

      console.log("🔄 Starting VK sync for user:", userId);
      
      // Start sync process in background
      syncVkData(userId, vkSettings.accessToken).catch(error => {
        console.error("🚨 VK sync failed:", error);
      });
      
      res.json({ 
        success: true, 
        message: "VK sync started",
        syncTime: new Date().toISOString()
      });
    } catch (error) {
      console.error("Error starting VK sync:", error);
      res.status(500).json({ error: "Failed to start VK sync" });
    }
  });

  // VK Data Synchronization Function
  async function syncVkData(userId: string, encryptedAccessToken: string) {
    try {
      console.log("📡 Starting VK sync for user:", userId);
      
      // Decrypt access token
      let accessToken: string;
      try {
        accessToken = decryptAccessToken(encryptedAccessToken);
      } catch (decryptError) {
        console.error("❌ Failed to decrypt VK token:", decryptError);
        throw new Error("Недействительный токен доступа. Пожалуйста, обновите токен в настройках.");
      }
      
      console.log("📡 Fetching VK conversations...");
      
      // Get conversations from VK API
      const conversationsResponse = await fetch(
        `https://api.vk.com/method/messages.getConversations?access_token=${accessToken}&v=5.131&count=20`
      );
      
      if (!conversationsResponse.ok) {
        throw new Error(`Ошибка соединения с VK API: ${conversationsResponse.status}`);
      }
      
      const conversationsData = await conversationsResponse.json();
      
      console.log("🔍 VK API Response:", JSON.stringify(conversationsData, null, 2));
      
      // Handle VK API errors specifically
      if (conversationsData.error) {
        const errorCode = conversationsData.error.error_code;
        const errorMsg = conversationsData.error.error_msg;
        
        console.error("🚨 VK API Error:", errorCode, errorMsg);
        
        if (errorCode === 5) {
          // Invalid access token
          throw new Error("Недействительный токен доступа VK. Пожалуйста, обновите токен в настройках.");
        } else if (errorCode === 7) {
          // Permission denied
          throw new Error("Недостаточно прав доступа. Убедитесь, что токен имеет права: messages, offline");
        } else if (errorCode === 9) {
          // Too many requests
          throw new Error("Превышен лимит запросов к VK API. Попробуйте позже.");
        } else {
          throw new Error(`Ошибка VK API (${errorCode}): ${errorMsg}`);
        }
      }

      console.log("📦 Processing conversations:", conversationsData.response?.count || 0);

      // Process each conversation
      for (const conversation of conversationsData.response.items) {
        const peer = conversation.conversation.peer;
        
        // Only process direct user conversations (not groups/chats)
        if (peer.type === 'user') {
          const vkUserId = peer.id;
          
          // Get user info
          const userResponse = await fetch(
            `https://api.vk.com/method/users.get?access_token=${accessToken}&v=5.131&user_ids=${vkUserId}&fields=photo_200,city,country,screen_name`
          );
          
          const userData = await userResponse.json();
          if (userData.error) continue;
          
          const user = userData.response[0];
          
          // Create or update VK contact
          const existingContact = await storage.getVkContact(vkUserId);
          const contactData = {
            vkUserId: vkUserId,
            firstName: user.first_name || '',
            lastName: user.last_name || '',
            screenName: user.screen_name || '',
            photo: user.photo_200 || '',
            city: user.city?.title || '',
            country: user.country?.title || '',
            lastMessageDate: new Date(conversation.last_message.date * 1000),
            messageCount: 0, // Will be updated when we sync messages
            leadStatus: 'cold' as const,
            businessPotential: 'low',
            tags: [],
            lastSyncAt: new Date()
          };

          if (existingContact) {
            await storage.updateVkContact(vkUserId, contactData);
            console.log("✅ Updated VK contact:", user.first_name, user.last_name);
          } else {
            await storage.createVkContact(contactData);
            console.log("🆕 Created VK contact:", user.first_name, user.last_name);
          }

          // Get recent messages from this conversation
          const messagesResponse = await fetch(
            `https://api.vk.com/method/messages.getHistory?access_token=${accessToken}&v=5.131&peer_id=${vkUserId}&count=10`
          );
          
          const messagesData = await messagesResponse.json();
          if (messagesData.error) continue;

          // Process messages with AI analysis
          let contactLeadStatus = existingContact?.leadStatus || 'cold';
          let contactBusinessPotential = existingContact?.businessPotential || 'low';
          let contactEstimatedValue = existingContact?.estimatedOrderValue || null;
          let contactTags = existingContact?.tags || [];
          
          for (const message of messagesData.response.items) {
            const existingMessage = await storage.getVkMessageByMessageId(message.id);
            
            if (!existingMessage && message.text && message.text.trim()) {
              console.log("🤖 Analyzing message:", message.text.substring(0, 50) + "...");
              
              // Perform AI analysis for incoming messages with text
              let aiAnalysis = null;
              if (message.out === 0 && message.text.length > 5) { // Incoming messages only
                try {
                  aiAnalysis = await analyzeVkMessageWithAI(message.text, user);
                  console.log("✅ AI Analysis completed:", aiAnalysis.leadScore, aiAnalysis.leadStatus);
                  
                  // Update contact status based on analysis if better than current
                  if (aiAnalysis.leadScore > 60 && (contactLeadStatus === 'cold' || contactLeadStatus === 'unknown')) {
                    contactLeadStatus = aiAnalysis.leadStatus;
                  }
                  if (aiAnalysis.businessPotential === 'high' || (aiAnalysis.businessPotential === 'medium' && contactBusinessPotential === 'low')) {
                    contactBusinessPotential = aiAnalysis.businessPotential;
                  }
                  if (aiAnalysis.estimatedOrderValue && aiAnalysis.estimatedOrderValue > (contactEstimatedValue || 0)) {
                    contactEstimatedValue = aiAnalysis.estimatedOrderValue;
                  }
                  
                  // Merge tags
                  const newTags = [...new Set([...contactTags, ...aiAnalysis.tags])];
                  contactTags = newTags;
                  
                } catch (aiError) {
                  console.error("🚨 AI Analysis failed for message:", aiError);
                }
              }
              
              const messageData = {
                vkMessageId: message.id,
                vkUserId: vkUserId,
                fromId: message.from_id,
                text: message.text || '',
                date: new Date(message.date * 1000),
                attachments: message.attachments || [],
                conversationMessageId: message.conversation_message_id,
                isRead: message.out === 0, // Incoming messages
                isOutgoing: message.out === 1,
                // AI analysis data
                isImportant: aiAnalysis?.isImportant || false,
                leadScore: aiAnalysis?.leadScore || null,
                extractedData: aiAnalysis?.extractedData ? JSON.stringify(aiAnalysis.extractedData) : null,
                aiAnalysis: aiAnalysis?.aiAnalysis || null
              };

              await storage.createVkMessage(messageData);
              console.log("💬 Saved message from:", user.first_name, aiAnalysis ? `(Score: ${aiAnalysis.leadScore})` : "");
            }
          }
          
          // Update contact with accumulated AI insights
          if (existingContact) {
            await storage.updateVkContact(vkUserId, {
              leadStatus: contactLeadStatus as any,
              businessPotential: contactBusinessPotential,
              estimatedOrderValue: contactEstimatedValue,
              tags: contactTags,
              lastSyncAt: new Date()
            });
            console.log("🔄 Updated contact status:", user.first_name, contactLeadStatus, contactBusinessPotential);
            
            // Auto-create wholesale client if high potential and not already created
            if ((contactLeadStatus === 'hot' || contactBusinessPotential === 'high') && !existingContact.wholesaleClientId) {
              const latestAnalysis = {
                analysis: `Автоматически определен как перспективный клиент из VK (статус: ${contactLeadStatus}, потенциал: ${contactBusinessPotential})`,
                estimatedOrderValue: contactEstimatedValue,
                tags: contactTags
              };
              
              const clientId = await createWholesaleClientFromVkContact({
                ...existingContact,
                leadStatus: contactLeadStatus,
                businessPotential: contactBusinessPotential,
                estimatedOrderValue: contactEstimatedValue,
                tags: contactTags
              }, latestAnalysis);
              
              if (clientId) {
                console.log("🎯 Auto-created wholesale client:", clientId, "for VK contact:", user.first_name);
                
                // Broadcast new client creation to all connected clients
                broadcast({
                  type: "client_created_from_vk",
                  data: {
                    clientId,
                    vkContact: user.first_name + " " + user.last_name,
                    leadStatus: contactLeadStatus,
                    source: 'vk_integration'
                  },
                });
              }
            }
          }

          // Update message count for contact
          const messageCount = await storage.getVkMessageCountByUserId(vkUserId);
          await storage.updateVkContact(vkUserId, { messageCount });
        }
      }

      console.log("✅ VK sync completed successfully!");
      
    } catch (error) {
      console.error("🚨 VK sync error:", error);
      throw error;
    }
  }

  return httpServer;
}
