import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Eye, TrendingUp, Settings, RefreshCw, CheckCircle, X, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { User } from "@shared/schema";

interface VkMonitoringProps {
  currentUser: User | null;
}

interface VkStats {
  totalContacts: number;
  hotLeads: number;
  warmLeads: number;
  coldLeads: number;
  unreadMessages: number;
  totalMessages: number;
  lastSync: string;
}

interface VkSettings {
  isActive: boolean;
  syncInterval: number;
  autoReplyEnabled: boolean;
  notificationsEnabled: boolean;
  leadScoringEnabled: boolean;
  accessToken?: string;
}

interface VkMessage {
  id: string;
  vkMessageId: number;
  vkUserId: number;
  text: string;
  isRead: boolean;
  isOutgoing: boolean;
  leadScore: number;
  createdAt: string;
  contact?: {
    firstName: string;
    lastName: string;
    leadStatus: string;
  };
}

export default function VkMonitoring({ currentUser }: VkMonitoringProps) {
  const [showSettings, setShowSettings] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // VK Statistics Query
  const { data: vkStats, isLoading: statsLoading } = useQuery<VkStats>({
    queryKey: ['/api/vk/stats'],
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  // VK Settings Query
  const { data: vkSettings, isLoading: settingsLoading } = useQuery<VkSettings>({
    queryKey: currentUser ? [`/api/vk/settings/${currentUser.id}`] : [],
    enabled: !!currentUser,
  });

  // Hot Leads Messages Query
  const { data: hotLeadMessages, isLoading: messagesLoading } = useQuery<VkMessage[]>({
    queryKey: ['/api/vk/messages/hot-leads'],
    enabled: vkSettings?.isActive === true,
    refetchInterval: 15000, // Refresh every 15 seconds when active
  });

  // Unread Messages Query
  const { data: unreadMessages } = useQuery<VkMessage[]>({
    queryKey: ['/api/vk/messages/unread'],
    enabled: vkSettings?.isActive === true,
    refetchInterval: 15000,
  });

  // Update VK Settings Mutation
  const updateSettingsMutation = useMutation({
    mutationFn: async (settings: Partial<VkSettings>) => {
      if (!currentUser) throw new Error("User not found");
      
      const response = await fetch(`/api/vk/settings/${currentUser.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      
      if (!response.ok) throw new Error('Failed to update VK settings');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/vk/settings/${currentUser?.id}`] });
      toast({
        title: "Настройки VK обновлены",
        description: "Изменения успешно сохранены",
      });
    },
    onError: () => {
      toast({
        title: "Ошибка",
        description: "Не удалось обновить настройки VK",
        variant: "destructive",
      });
    },
  });

  // Manual Sync Mutation
  const syncMutation = useMutation({
    mutationFn: async () => {
      if (!currentUser) throw new Error("User not found");
      
      const response = await fetch(`/api/vk/sync/${currentUser.id}`, {
        method: 'POST',
      });
      
      if (!response.ok) throw new Error('Failed to sync VK data');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/vk/stats'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/messages/hot-leads'] });
      queryClient.invalidateQueries({ queryKey: ['/api/vk/messages/unread'] });
      toast({
        title: "Синхронизация VK",
        description: "Данные успешно обновлены",
      });
    },
  });

  const handleToggleActive = (isActive: boolean) => {
    updateSettingsMutation.mutate({ isActive });
  };

  const handleSaveAccessToken = () => {
    if (!accessToken.trim()) {
      toast({
        title: "Ошибка",
        description: "Введите токен доступа VK",
        variant: "destructive",
      });
      return;
    }

    updateSettingsMutation.mutate({ 
      accessToken: accessToken.trim(),
      isActive: true
    });
    setAccessToken("");
    setShowSettings(false);
  };

  const formatTimeAgo = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    
    if (diffMins < 1) return "только что";
    if (diffMins < 60) return `${diffMins} мин назад`;
    if (diffMins < 1440) return `${Math.floor(diffMins / 60)} ч назад`;
    return `${Math.floor(diffMins / 1440)} дн назад`;
  };

  const getLeadBadgeColor = (status: string) => {
    switch (status) {
      case 'hot': return 'bg-red-500/20 text-red-400 border-red-500/30';
      case 'warm': return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
      case 'cold': return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
      default: return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
    }
  };

  if (!currentUser) {
    return (
      <div className="p-4">
        <div className="text-center text-gray-500">
          Войдите в систему для доступа к VK мониторингу
        </div>
      </div>
    );
  }

  return (
    <div className="p-4">
      {/* VK Integration Header */}
      <div className="holographic rounded-xl p-3 neon-glow bg-blue-500/10 mb-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center space-x-3">
            <div className="w-8 h-8 bg-blue-500/20 rounded-full flex items-center justify-center neon-glow">
              <MessageCircle className="text-sm text-blue-300" />
            </div>
            <div>
              <span className="font-medium text-blue-300 block">VK Мониторинг</span>
              <div className="flex items-center space-x-2 mt-1">
                <div className={`w-2 h-2 rounded-full ${vkSettings?.isActive ? 'bg-green-400 animate-pulse' : 'bg-gray-500'}`}></div>
                <span className="text-xs text-blue-400">
                  {vkSettings?.isActive ? 'Активен' : 'Не активен'}
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending || !vkSettings?.isActive}
              className="text-blue-400 hover:text-blue-300 hover:bg-blue-900/20 p-2"
              data-testid="button-vk-sync"
            >
              <RefreshCw className={`h-4 w-4 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowSettings(!showSettings)}
              className="text-blue-400 hover:text-blue-300 hover:bg-blue-900/20 p-2"
              data-testid="button-vk-settings"
            >
              <Settings className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Quick Stats */}
        {vkStats && (
          <div className="grid grid-cols-2 gap-2">
            <div className="text-center p-2 rounded bg-black/20">
              <div className="text-lg font-bold text-red-400">{vkStats.hotLeads}</div>
              <div className="text-xs text-red-300">Горячие лиды</div>
            </div>
            <div className="text-center p-2 rounded bg-black/20">
              <div className="text-lg font-bold text-blue-400">{vkStats.unreadMessages}</div>
              <div className="text-xs text-blue-300">Непрочитанные</div>
            </div>
          </div>
        )}
      </div>

      {/* Settings Panel */}
      {showSettings && (
        <div className="holographic rounded-xl p-4 neon-glow bg-black/20 mb-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-medium text-blue-300">Настройки VK</h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowSettings(false)}
              className="text-gray-400 hover:text-gray-300 p-1"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="space-y-4">
            {/* Connection Status */}
            <div className="flex items-center justify-between">
              <Label htmlFor="vk-active" className="text-sm text-blue-300">
                Активировать VK мониторинг
              </Label>
              <Switch
                id="vk-active"
                checked={vkSettings?.isActive || false}
                onCheckedChange={handleToggleActive}
                disabled={updateSettingsMutation.isPending}
              />
            </div>

            <Separator className="bg-blue-500/20" />

            {/* Access Token Input */}
            <div className="space-y-2">
              <Label htmlFor="access-token" className="text-sm text-blue-300">
                Токен доступа VK API
              </Label>
              <div className="flex space-x-2">
                <Input
                  id="access-token"
                  type="password"
                  placeholder="Введите ваш VK токен..."
                  value={accessToken}
                  onChange={(e) => setAccessToken(e.target.value)}
                  className="bg-black/20 border-blue-500/30 text-blue-100"
                />
                <Button
                  onClick={handleSaveAccessToken}
                  disabled={!accessToken.trim() || updateSettingsMutation.isPending}
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <CheckCircle className="h-4 w-4" />
                </Button>
              </div>
              <p className="text-xs text-blue-400/70">
                Получите токен доступа в настройках VK API для вашего приложения
              </p>
            </div>

            {/* Additional Settings */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="text-sm text-blue-300">Уведомления</Label>
                <Switch
                  checked={vkSettings?.notificationsEnabled || false}
                  onCheckedChange={(enabled) => updateSettingsMutation.mutate({ notificationsEnabled: enabled })}
                />
              </div>
              <div className="flex items-center justify-between">
                <Label className="text-sm text-blue-300">Оценка лидов</Label>
                <Switch
                  checked={vkSettings?.leadScoringEnabled || false}
                  onCheckedChange={(enabled) => updateSettingsMutation.mutate({ leadScoringEnabled: enabled })}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VK Data Tabs */}
      {vkSettings?.isActive && (
        <Tabs defaultValue="hot-leads" className="space-y-4">
          <TabsList className="grid w-full grid-cols-2 bg-black/50 border border-blue-500/30">
            <TabsTrigger value="hot-leads" className="flex items-center space-x-2">
              <TrendingUp className="h-4 w-4" />
              <span>Горячие лиды</span>
            </TabsTrigger>
            <TabsTrigger value="messages" className="flex items-center space-x-2">
              <Eye className="h-4 w-4" />
              <span>Сообщения</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="hot-leads" className="space-y-3">
            <ScrollArea className="h-48">
              {hotLeadMessages && hotLeadMessages.length > 0 ? (
                <div className="space-y-2">
                  {hotLeadMessages.map((message) => (
                    <div 
                      key={message.id} 
                      className="p-3 rounded-lg bg-black/20 border border-red-500/30 hover:bg-red-500/5 transition-colors"
                    >
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex items-center space-x-2">
                          <span className="text-sm font-medium text-red-300">
                            {message.contact?.firstName} {message.contact?.lastName}
                          </span>
                          <Badge className={getLeadBadgeColor(message.contact?.leadStatus || '')}>
                            {message.contact?.leadStatus}
                          </Badge>
                        </div>
                        <span className="text-xs text-gray-400">
                          {formatTimeAgo(message.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm text-gray-300 line-clamp-2">
                        {message.text}
                      </p>
                      <div className="flex items-center justify-between mt-2">
                        <div className="flex items-center space-x-2">
                          <span className="text-xs text-gray-400">Оценка:</span>
                          <span className="text-xs font-medium text-red-400">
                            {message.leadScore}/100
                          </span>
                        </div>
                        {!message.isRead && (
                          <Badge className="bg-red-500/20 text-red-400 border-red-500/30">
                            Новое
                          </Badge>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8">
                  <p className="text-sm text-gray-500">
                    Нет горячих лидов
                  </p>
                </div>
              )}
            </ScrollArea>
          </TabsContent>

          <TabsContent value="messages" className="space-y-3">
            <ScrollArea className="h-48">
              {unreadMessages && unreadMessages.length > 0 ? (
                <div className="space-y-2">
                  {unreadMessages.map((message) => (
                    <div 
                      key={message.id} 
                      className="p-3 rounded-lg bg-black/20 border border-blue-500/30 hover:bg-blue-500/5 transition-colors"
                    >
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex items-center space-x-2">
                          <span className="text-sm font-medium text-blue-300">
                            {message.contact?.firstName} {message.contact?.lastName}
                          </span>
                          {message.contact?.leadStatus && (
                            <Badge className={getLeadBadgeColor(message.contact.leadStatus)}>
                              {message.contact.leadStatus}
                            </Badge>
                          )}
                        </div>
                        <span className="text-xs text-gray-400">
                          {formatTimeAgo(message.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm text-gray-300 line-clamp-2">
                        {message.text}
                      </p>
                      <div className="flex items-center justify-between mt-2">
                        <div className="flex items-center space-x-2">
                          <span className="text-xs text-gray-400">Оценка:</span>
                          <span className="text-xs font-medium text-blue-400">
                            {message.leadScore}/100
                          </span>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-blue-400 hover:text-blue-300 p-1"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8">
                  <p className="text-sm text-gray-500">
                    Нет непрочитанных сообщений
                  </p>
                </div>
              )}
            </ScrollArea>
          </TabsContent>
        </Tabs>
      )}

      {/* Setup Message for Inactive VK */}
      {!vkSettings?.isActive && (
        <div className="text-center py-8">
          <div className="w-16 h-16 bg-blue-500/20 rounded-full flex items-center justify-center neon-glow mx-auto mb-4">
            <MessageCircle className="text-2xl text-blue-300" />
          </div>
          <h3 className="text-lg font-medium text-blue-300 mb-2">
            VK Мониторинг отключен
          </h3>
          <p className="text-sm text-blue-400/70 max-w-xs mx-auto mb-4">
            Настройте интеграцию с VK для мониторинга сообщений и автоматического поиска клиентов
          </p>
          <Button
            onClick={() => setShowSettings(true)}
            className="bg-blue-600 hover:bg-blue-700 text-white"
            data-testid="button-setup-vk"
          >
            <Settings className="h-4 w-4 mr-2" />
            Настроить VK
          </Button>
        </div>
      )}
    </div>
  );
}