import React from 'react';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

interface ClickableVariantsProps {
  content: string;
  messageId: string;
  chatType: string;
  currentUserId?: string;
}

export function ClickableVariants({ content, messageId, chatType, currentUserId }: ClickableVariantsProps) {
  const { toast } = useToast();

  // Регулярные выражения для поиска вариантов принтов
  const variantPatterns = [
    // Формат: **Вариант 1: "Название"**
    { pattern: /(\*\*Вариант \d+:[^*]*\*\*)/gi, type: 'variant-full' },
    // Формат: ◆ ВАРИАНТ 1: "Название" ◆
    { pattern: /(◆ ВАРИАНТ \d+:[^◆]*◆)/gi, type: 'diamond-variant' },
    // Формат: Вариант 1: **Название**
    { pattern: /(Вариант \d+:\s*\*\*[^*]*\*\*)/gi, type: 'variant-simple' },
    // Формат: ## 🖋️ Вариант 1: **Название**
    { pattern: /(## 🖋️ Вариант \d+:[^*]*\*\*[^*]*\*\*)/gi, type: 'emoji-variant' },
    // Формат нумерованный: 1. **Название**
    { pattern: /(\d+\.\s*\*\*[^*]*\*\*)/gi, type: 'numbered' },
  ];

  const handleVariantClick = async (variantText: string, variantNumber: number) => {
    if (!currentUserId) {
      toast({
        title: "Ошибка",
        description: "Необходимо войти в систему",
        variant: "destructive",
      });
      return;
    }

    try {
      toast({
        title: "🎨 Генерация принта",
        description: `Создаю ${variantText.toLowerCase()}...`,
      });

      // Отправляем запрос на генерацию конкретного варианта
      await apiRequest('POST', '/api/generate-variant', {
        variantNumber,
        variantText,
        originalMessageId: messageId,
        chatType,
        userId: currentUserId,
      });

    } catch (error) {
      console.error('Error generating variant:', error);
      toast({
        title: "Ошибка",
        description: "Не удалось сгенерировать принт. Попробуйте снова.",
        variant: "destructive",
      });
    }
  };

  const parseVariants = (text: string) => {
    const variants: Array<{ text: string; number: number; startIndex: number; endIndex: number }> = [];
    
    console.log('🔍 ClickableVariants: Парсим текст:', text.substring(0, 200));
    
    variantPatterns.forEach(({ pattern, type }) => {
      let match;
      const regex = new RegExp(pattern);
      
      while ((match = regex.exec(text)) !== null) {
        console.log(`🎯 Найден вариант (${type}):`, match[0]);
        
        // Извлекаем номер варианта
        const variantNumberMatch = match[0].match(/(?:Вариант\s+|^\d+\.)\s*(\d+)/i);
        const variantNumber = variantNumberMatch ? parseInt(variantNumberMatch[1]) : variants.length + 1;
        
        variants.push({
          text: match[0],
          number: variantNumber,
          startIndex: match.index,
          endIndex: match.index + match[0].length
        });
      }
    });

    console.log(`📊 Всего найдено вариантов: ${variants.length}`, variants);
    return variants.sort((a, b) => a.startIndex - b.startIndex);
  };

  const renderContentWithClickableVariants = () => {
    const variants = parseVariants(content);
    
    if (variants.length === 0) {
      return (
        <div 
          className="whitespace-pre-wrap text-xs"
          dangerouslySetInnerHTML={{ __html: content.replace(/\n/g, '<br>') }}
        />
      );
    }

    const elements = [];
    let lastIndex = 0;

    variants.forEach((variant, index) => {
      // Добавляем текст до варианта
      if (variant.startIndex > lastIndex) {
        const textBefore = content.slice(lastIndex, variant.startIndex);
        elements.push(
          <div 
            key={`text-${index}`}
            className="whitespace-pre-wrap inline text-xs"
            dangerouslySetInnerHTML={{ __html: textBefore.replace(/\n/g, '<br>') }}
          />
        );
      }

      // Добавляем кликабельный вариант
      const cleanVariantText = variant.text.replace(/[*#]/g, '').trim();
      elements.push(
        <div
          key={`variant-${index}`}
          className="clickable-variant cursor-pointer bg-purple-500/20 hover:bg-purple-500/40 border border-purple-400/50 hover:border-purple-400 rounded-lg px-3 py-2 my-2 transition-all duration-200 transform hover:-translate-y-0.5 hover:shadow-lg inline-block w-full"
          onClick={() => handleVariantClick(variant.text, variant.number)}
          title="Нажмите, чтобы сгенерировать этот вариант"
          data-testid={`clickable-variant-${variant.number}`}
          style={{ 
            boxShadow: '0 0 10px rgba(147, 51, 234, 0.2)',
            border: '1px solid rgba(147, 51, 234, 0.5)'
          }}
        >
          <div className="flex items-center justify-between">
            <span className="font-medium text-purple-200 flex-1 text-xs">
              {cleanVariantText}
            </span>
            <span className="text-[10px] text-purple-400 opacity-70 ml-2 flex-shrink-0">
              🖱️ кликабельно
            </span>
          </div>
        </div>
      );

      lastIndex = variant.endIndex;
    });

    // Добавляем оставшийся текст после последнего варианта
    if (lastIndex < content.length) {
      const textAfter = content.slice(lastIndex);
      elements.push(
        <div 
          key="text-end"
          className="whitespace-pre-wrap inline text-xs"
          dangerouslySetInnerHTML={{ __html: textAfter.replace(/\n/g, '<br>') }}
        />
      );
    }

    return <div className="space-y-1">{elements}</div>;
  };

  return renderContentWithClickableVariants();
}