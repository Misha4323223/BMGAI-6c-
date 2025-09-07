import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { 
  AlertDialog, 
  AlertDialogAction, 
  AlertDialogCancel, 
  AlertDialogContent, 
  AlertDialogDescription, 
  AlertDialogFooter, 
  AlertDialogHeader, 
  AlertDialogTitle 
} from "@/components/ui/alert-dialog";
import { Check, X, Palette, Shirt, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

interface DesignVariant {
  id: string;
  title: string;
  description: string;
  imageUrl?: string;
  type: 'concept' | 'prints';
  details: string[];
}

interface DesignVariantSelectorProps {
  variants: DesignVariant[];
  onVariantSelect: (variantId: string) => void;
  onRequestMore: () => void;
  onCancel: () => void;
  isLoading?: boolean;
  selectedVariantId?: string;
}

export default function DesignVariantSelector({
  variants,
  onVariantSelect,
  onRequestMore,
  onCancel,
  isLoading = false,
  selectedVariantId
}: DesignVariantSelectorProps) {
  const [selectedId, setSelectedId] = useState<string>(selectedVariantId || "");
  const [showConfirmation, setShowConfirmation] = useState(false);

  const selectedVariant = variants.find(v => v.id === selectedId);

  const handleConfirmSelection = () => {
    if (selectedId) {
      onVariantSelect(selectedId);
      setShowConfirmation(false);
    }
  };

  const handleSelectVariant = (variantId: string) => {
    setSelectedId(variantId);
    setShowConfirmation(true);
  };

  if (variants.length === 0) {
    return null;
  }

  return (
    <>
      <Card className="border-purple-500/30 bg-purple-900/20 backdrop-blur-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-purple-300 flex items-center space-x-2">
            <Palette className="h-5 w-5" />
            <span>Выберите вариант дизайна</span>
          </CardTitle>
          <CardDescription className="text-purple-400/70">
            AI предлагает {variants.length} вариант{variants.length > 1 ? 'а' : ''} для вашего проекта
          </CardDescription>
        </CardHeader>
        
        <CardContent className="space-y-4">
          <RadioGroup 
            value={selectedId} 
            onValueChange={setSelectedId}
            className="space-y-3"
          >
            {variants.map((variant, index) => (
              <div key={variant.id} className="relative">
                <Label
                  htmlFor={variant.id}
                  className={cn(
                    "flex items-start space-x-3 p-4 rounded-lg border cursor-pointer transition-all",
                    "hover:bg-purple-500/10 hover:border-purple-400/50",
                    selectedId === variant.id 
                      ? "bg-purple-500/20 border-purple-400 neon-glow" 
                      : "border-purple-500/30"
                  )}
                  data-testid={`design-variant-${index}`}
                >
                  <RadioGroupItem 
                    value={variant.id} 
                    id={variant.id}
                    className="mt-1"
                  />
                  
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center space-x-2">
                      <h4 className="text-sm font-medium text-purple-300">
                        Вариант {index + 1}: {variant.title}
                      </h4>
                      <Badge 
                        variant="outline" 
                        className={cn(
                          "text-xs",
                          variant.type === 'concept' 
                            ? "border-blue-400 text-blue-300" 
                            : "border-pink-400 text-pink-300"
                        )}
                      >
                        {variant.type === 'concept' ? (
                          <>
                            <Shirt className="h-3 w-3 mr-1" />
                            Концепт
                          </>
                        ) : (
                          <>
                            <Palette className="h-3 w-3 mr-1" />
                            Принт
                          </>
                        )}
                      </Badge>
                    </div>
                    
                    <p className="text-sm text-purple-400/80">
                      {variant.description}
                    </p>
                    
                    {variant.imageUrl && (
                      <div className="mt-2">
                        <img 
                          src={variant.imageUrl}
                          alt={variant.title}
                          className="rounded-md max-w-full h-32 object-cover border border-purple-500/30"
                        />
                      </div>
                    )}
                    
                    {variant.details.length > 0 && (
                      <div className="mt-2">
                        <h5 className="text-xs font-medium text-purple-300 mb-1">Детали:</h5>
                        <ul className="text-xs text-purple-400/70 space-y-1">
                          {variant.details.map((detail, i) => (
                            <li key={i} className="flex items-start space-x-1">
                              <span className="text-purple-400">•</span>
                              <span>{detail}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </Label>
              </div>
            ))}
          </RadioGroup>
          
          {/* Действия */}
          <div className="flex flex-col sm:flex-row gap-2 pt-4 border-t border-purple-500/30">
            <Button
              onClick={() => selectedId && setShowConfirmation(true)}
              disabled={!selectedId || isLoading}
              className="flex-1 bg-purple-500 hover:bg-purple-600 text-white"
              data-testid="button-select-variant"
            >
              <Check className="h-4 w-4 mr-2" />
              Выбрать этот вариант
            </Button>
            
            <Button
              onClick={onRequestMore}
              disabled={isLoading}
              variant="outline"
              className="border-purple-400 text-purple-300 hover:bg-purple-500/10"
              data-testid="button-request-more"
            >
              <RefreshCw className="h-4 w-4 mr-2" />
              Еще варианты
            </Button>
            
            <Button
              onClick={onCancel}
              disabled={isLoading}
              variant="ghost"
              className="text-purple-400 hover:text-purple-300 hover:bg-purple-500/10"
              data-testid="button-cancel-selection"
            >
              <X className="h-4 w-4 mr-2" />
              Отменить
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Диалог подтверждения */}
      <AlertDialog open={showConfirmation} onOpenChange={setShowConfirmation}>
        <AlertDialogContent className="border-purple-500/30 bg-gray-900">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-purple-300">
              Подтвердите выбор дизайна
            </AlertDialogTitle>
            <AlertDialogDescription className="text-purple-400/70">
              {selectedVariant && (
                <div className="space-y-3 mt-4">
                  <p>Вы выбрали: <span className="font-medium text-purple-300">{selectedVariant.title}</span></p>
                  <p className="text-sm">{selectedVariant.description}</p>
                  
                  {selectedVariant.imageUrl && (
                    <img 
                      src={selectedVariant.imageUrl}
                      alt={selectedVariant.title}
                      className="rounded-md max-w-full h-24 object-cover border border-purple-500/30"
                    />
                  )}
                  
                  <div className="text-sm">
                    <p className="text-purple-300 font-medium">Что будет дальше:</p>
                    <ul className="mt-1 text-purple-400/80 space-y-1">
                      <li>• AI разработает детальное техническое задание</li>
                      <li>• Будут созданы дополнительные эскизы и чертежи</li>
                      <li>• Вы получите файлы для производства</li>
                    </ul>
                  </div>
                </div>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-purple-500/30 text-purple-400 hover:bg-purple-500/10">
              Назад к выбору
            </AlertDialogCancel>
            <AlertDialogAction 
              onClick={handleConfirmSelection}
              className="bg-purple-500 hover:bg-purple-600 text-white"
              data-testid="button-confirm-selection"
            >
              Подтвердить выбор
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}