import { WholesaleClientWithUser } from "@shared/schema";
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogClose 
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { 
  Building2,
  Globe,
  Mail,
  Phone,
  MapPin,
  Calendar,
  Building,
  Store,
  Factory,
  ExternalLink,
  Copy,
  MessageCircle,
  User,
  Clock,
  FileText,
  Tag,
  Target,
  DollarSign,
  Users,
  ShoppingCart,
  TrendingUp,
  Home
} from "lucide-react";
import { format } from "date-fns";
import { useToast } from "@/hooks/use-toast";

interface ClientDetailModalProps {
  client: WholesaleClientWithUser | null;
  isOpen: boolean;
  onClose: () => void;
}

// Helper function to get business type icon
function getBusinessTypeIcon(businessType: string | null) {
  switch (businessType) {
    case "retail":
      return <Store className="h-5 w-5" />;
    case "production":
      return <Factory className="h-5 w-5" />;
    case "distribution":
      return <Building className="h-5 w-5" />;
    case "brand":
      return <Building2 className="h-5 w-5" />;
    default:
      return <Building2 className="h-5 w-5" />;
  }
}

// Helper function to get status color and display name
function getStatusInfo(status: string | null) {
  switch (status) {
    case "potential":
      return { 
        color: "bg-cyan-500/20 text-cyan-300 border-cyan-500/30", 
        name: "Потенциальный" 
      };
    case "active":
      return { 
        color: "bg-green-500/20 text-green-300 border-green-500/30", 
        name: "Активный" 
      };
    case "partner":
      return { 
        color: "bg-orange-500/20 text-orange-300 border-orange-500/30", 
        name: "Партнер" 
      };
    case "cold":
      return { 
        color: "bg-blue-500/20 text-blue-300 border-blue-500/30", 
        name: "Холодный" 
      };
    default:
      return { 
        color: "bg-gray-500/20 text-gray-300 border-gray-500/30", 
        name: status 
      };
  }
}

// Helper function to get business type display name
function getBusinessTypeDisplay(businessType: string | null) {
  switch (businessType) {
    case "retail":
      return "Розничная торговля";
    case "production":
      return "Производство";
    case "distribution":
      return "Дистрибуция";
    case "brand":
      return "Бренд";
    default:
      return businessType;
  }
}

// Helper function to get region display name
function getRegionDisplay(region: string | null) {
  switch (region) {
    case "moscow":
      return "Москва";
    case "spb":
      return "Санкт-Петербург";
    case "ekb":
      return "Екатеринбург";
    case "nsk":
      return "Новосибирск";
    case "kzn":
      return "Казань";
    default:
      return region;
  }
}

export default function ClientDetailModal({ client, isOpen, onClose }: ClientDetailModalProps) {
  const { toast } = useToast();

  if (!client) return null;

  const statusInfo = getStatusInfo(client.status);

  const handleCopyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    toast({ 
      title: "Скопировано!", 
      description: `${label} скопирован в буфер обмена` 
    });
  };

  const handleOpenWebsite = () => {
    if (client.website) {
      window.open(client.website, '_blank', 'noopener,noreferrer');
    }
  };

  const handleSendEmail = () => {
    if (client.contactEmail) {
      window.open(`mailto:${client.contactEmail}`, '_blank');
    }
  };

  const handleCall = () => {
    if (client.contactPhone) {
      window.open(`tel:${client.contactPhone}`, '_blank');
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl bg-black/95 border-orange-500/30 max-h-[80vh] overflow-y-auto">
        <DialogHeader className="space-y-4">
          <div className="flex items-start justify-between">
            <div className="flex items-center space-x-3">
              {getBusinessTypeIcon(client.businessType)}
              <div>
                <DialogTitle className="text-xl text-orange-300">
                  {client.companyName}
                </DialogTitle>
                <p className="text-sm text-orange-400/70 mt-1">
                  {getBusinessTypeDisplay(client.businessType)}
                </p>
              </div>
            </div>
            <Badge 
              variant="outline" 
              className={`${statusInfo.color} text-sm px-3 py-1`}
            >
              {statusInfo.name}
            </Badge>
          </div>
        </DialogHeader>

        <div className="space-y-6">
          {/* Contact Information */}
          <div>
            <h3 className="text-lg font-medium text-orange-300 mb-3 flex items-center">
              <Phone className="h-5 w-5 mr-2" />
              Контактная информация
            </h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {client.contactEmail && (
                <div className="space-y-2">
                  <label className="text-sm text-orange-400/70">Email</label>
                  <div className="flex items-center space-x-2">
                    <Mail className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100 flex-1">{client.contactEmail}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleCopyText(client.contactEmail!, "Email")}
                      className="h-8 w-8 p-0 hover:bg-orange-500/20"
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              )}

              {client.contactPhone && (
                <div className="space-y-2">
                  <label className="text-sm text-orange-400/70">Телефон</label>
                  <div className="flex items-center space-x-2">
                    <Phone className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100 flex-1">{client.contactPhone}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleCopyText(client.contactPhone!, "Телефон")}
                      className="h-8 w-8 p-0 hover:bg-orange-500/20"
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              )}

              {client.website && (
                <div className="space-y-2 md:col-span-2">
                  <label className="text-sm text-orange-400/70">Веб-сайт</label>
                  <div className="flex items-center space-x-2">
                    <Globe className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100 flex-1 truncate">{client.website}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleCopyText(client.website!, "Ссылка")}
                      className="h-8 w-8 p-0 hover:bg-orange-500/20"
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <label className="text-sm text-orange-400/70">Регион</label>
                <div className="flex items-center space-x-2">
                  <MapPin className="h-4 w-4 text-orange-400" />
                  <span className="text-orange-100">{getRegionDisplay(client.region)}</span>
                </div>
              </div>

              {client.companySize && (
                <div className="space-y-2">
                  <label className="text-sm text-orange-400/70">Размер компании</label>
                  <div className="flex items-center space-x-2">
                    <Building2 className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100 capitalize">{client.companySize}</span>
                  </div>
                </div>
              )}

              {client.fullAddress && (
                <div className="space-y-2 md:col-span-2">
                  <label className="text-sm text-orange-400/70">Полный адрес</label>
                  <div className="flex items-center space-x-2">
                    <Home className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100">{client.fullAddress}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleCopyText(client.fullAddress!, "Адрес")}
                      className="h-8 w-8 p-0 hover:bg-orange-500/20"
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <Separator className="border-orange-500/20" />

          {/* Additional Information */}
          <div>
            <h3 className="text-lg font-medium text-orange-300 mb-3 flex items-center">
              <FileText className="h-5 w-5 mr-2" />
              Дополнительная информация
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {client.priceSegment && (
                <div>
                  <label className="text-sm text-orange-400/70">Ценовой сегмент</label>
                  <div className="flex items-center space-x-2 mt-1">
                    <DollarSign className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100 capitalize">{client.priceSegment}</span>
                  </div>
                </div>
              )}

              {client.targetAudience && (
                <div>
                  <label className="text-sm text-orange-400/70">Целевая аудитория</label>
                  <div className="flex items-center space-x-2 mt-1">
                    <Target className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100">{client.targetAudience}</span>
                  </div>
                </div>
              )}

              {client.foundingYear && (
                <div>
                  <label className="text-sm text-orange-400/70">Год основания</label>
                  <div className="flex items-center space-x-2 mt-1">
                    <Calendar className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100">{client.foundingYear}</span>
                  </div>
                </div>
              )}

              {client.storeCount && (
                <div>
                  <label className="text-sm text-orange-400/70">Количество торговых точек</label>
                  <div className="flex items-center space-x-2 mt-1">
                    <Store className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100">{client.storeCount}</span>
                  </div>
                </div>
              )}

              {client.revenue && (
                <div>
                  <label className="text-sm text-orange-400/70">Выручка/Оборот</label>
                  <div className="flex items-center space-x-2 mt-1">
                    <TrendingUp className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100">{client.revenue}</span>
                  </div>
                </div>
              )}

              {client.employeeCount && (
                <div>
                  <label className="text-sm text-orange-400/70">Количество сотрудников</label>
                  <div className="flex items-center space-x-2 mt-1">
                    <Users className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100">{client.employeeCount}</span>
                  </div>
                </div>
              )}

              {client.estimatedVolume && (
                <div className="md:col-span-2">
                  <label className="text-sm text-orange-400/70">Предполагаемый объем заказов</label>
                  <p className="text-orange-100 mt-1">{client.estimatedVolume}</p>
                </div>
              )}
            </div>

            {client.salesChannels && client.salesChannels.length > 0 && (
              <div className="mt-4">
                <label className="text-sm text-orange-400/70">Каналы продаж</label>
                <div className="flex flex-wrap gap-2 mt-1">
                  {client.salesChannels.map((channel) => (
                    <Badge 
                      key={channel} 
                      variant="secondary" 
                      className="bg-blue-500/10 text-blue-300 border-blue-500/20"
                    >
                      <ShoppingCart className="h-3 w-3 mr-1" />
                      {channel === 'online-only' ? 'Только онлайн' : 
                       channel === 'offline-only' ? 'Только офлайн' : 
                       channel === 'omnichannel' ? 'Омниканал' : channel}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {client.productCategories && client.productCategories.length > 0 && (
              <div className="mt-4">
                <label className="text-sm text-orange-400/70">Категории товаров</label>
                <div className="flex flex-wrap gap-2 mt-1">
                  {client.productCategories.map((category) => (
                    <Badge 
                      key={category} 
                      variant="secondary" 
                      className="bg-orange-500/10 text-orange-300 border-orange-500/20"
                    >
                      {category}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {client.socialMedia && client.socialMedia.length > 0 && (
              <div className="mt-4">
                <label className="text-sm text-orange-400/70">Социальные сети</label>
                <div className="space-y-1 mt-1">
                  {client.socialMedia.map((social) => (
                    <div key={social} className="flex items-center space-x-2">
                      <Globe className="h-3 w-3 text-orange-400" />
                      <a 
                        href={social} 
                        target="_blank" 
                        rel="noopener noreferrer"
                        className="text-orange-100 hover:text-orange-300 transition-colors text-sm truncate"
                      >
                        {social}
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {client.notes && (
              <div className="mt-4">
                <label className="text-sm text-orange-400/70">Заметки</label>
                <p className="text-orange-100 mt-1 text-sm leading-relaxed">{client.notes}</p>
              </div>
            )}
          </div>

          <Separator className="border-orange-500/20" />

          {/* System Information */}
          <div>
            <h3 className="text-lg font-medium text-orange-300 mb-3 flex items-center">
              <Clock className="h-5 w-5 mr-2" />
              Системная информация
            </h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="text-orange-400/70">Добавлен</label>
                <div className="flex items-center space-x-2 mt-1">
                  <Calendar className="h-4 w-4 text-orange-400" />
                  <span className="text-orange-100">
                    {client.createdAt ? format(new Date(client.createdAt), "dd.MM.yyyy HH:mm") : "—"}
                  </span>
                </div>
              </div>

              {client.lastContact && (
                <div>
                  <label className="text-orange-400/70">Последний контакт</label>
                  <div className="flex items-center space-x-2 mt-1">
                    <MessageCircle className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100">
                      {format(new Date(client.lastContact), "dd.MM.yyyy HH:mm")}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="text-orange-400/70">Источник</label>
                <div className="flex items-center space-x-2 mt-1">
                  <User className="h-4 w-4 text-orange-400" />
                  <span className="text-orange-100">
                    {client.foundBy === "AI" ? "Автоматический поиск" : "Ручное добавление"}
                  </span>
                </div>
              </div>

              {client.addedByUser && (
                <div>
                  <label className="text-orange-400/70">Добавил</label>
                  <div className="flex items-center space-x-2 mt-1">
                    <User className="h-4 w-4 text-orange-400" />
                    <span className="text-orange-100">{client.addedByUser.displayName}</span>
                  </div>
                </div>
              )}
            </div>

            {client.aiTags && client.aiTags.length > 0 && (
              <div className="mt-4">
                <label className="text-sm text-orange-400/70">AI теги</label>
                <div className="flex flex-wrap gap-2 mt-1">
                  {client.aiTags.map((tag) => (
                    <Badge 
                      key={tag} 
                      variant="secondary" 
                      className="text-xs bg-orange-500/10 text-orange-400 border-orange-500/20"
                    >
                      <Tag className="h-3 w-3 mr-1" />
                      {tag}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>

          <Separator className="border-orange-500/20" />

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-3 pt-2">
            {client.website && (
              <Button
                onClick={handleOpenWebsite}
                className="bg-orange-500/20 hover:bg-orange-500/30 text-orange-300 border border-orange-500/30"
                data-testid="button-open-website"
              >
                <Globe className="h-4 w-4 mr-2" />
                Открыть сайт
                <ExternalLink className="h-3 w-3 ml-1" />
              </Button>
            )}
            
            {client.contactEmail && (
              <Button
                onClick={handleSendEmail}
                className="bg-blue-500/20 hover:bg-blue-500/30 text-blue-300 border border-blue-500/30"
                data-testid="button-send-email"
              >
                <Mail className="h-4 w-4 mr-2" />
                Написать email
              </Button>
            )}
            
            {client.contactPhone && (
              <Button
                onClick={handleCall}
                className="bg-green-500/20 hover:bg-green-500/30 text-green-300 border border-green-500/30"
                data-testid="button-call"
              >
                <Phone className="h-4 w-4 mr-2" />
                Позвонить
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}