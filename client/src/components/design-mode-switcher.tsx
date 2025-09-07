import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Palette, Shirt } from "lucide-react";
import { cn } from "@/lib/utils";

interface DesignModeSwitcherProps {
  userId: string;
  onModeChange?: (mode: "concept" | "prints") => void;
}

export function DesignModeSwitcher({ userId, onModeChange }: DesignModeSwitcherProps) {
  const [currentMode, setCurrentMode] = useState<"concept" | "prints">("concept");
  const [isLoading, setIsLoading] = useState(false);

  // Загружаем текущий режим при монтировании компонента
  useEffect(() => {
    const fetchMode = async () => {
      try {
        const response = await fetch(`/api/design-mode/${userId}`);
        if (response.ok) {
          const data = await response.json();
          setCurrentMode(data.mode || "concept");
        }
      } catch (error) {
        console.error("Error fetching design mode:", error);
      }
    };
    
    if (userId) {
      fetchMode();
    }
  }, [userId]);

  const switchMode = async (mode: "concept" | "prints") => {
    if (mode === currentMode || isLoading) return;
    
    setIsLoading(true);
    try {
      const response = await fetch(`/api/design-mode/${userId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode })
      });
      
      if (response.ok) {
        setCurrentMode(mode);
        onModeChange?.(mode);
      } else {
        console.error("Failed to switch mode");
      }
    } catch (error) {
      console.error("Error switching mode:", error);
    }
    setIsLoading(false);
  };

  return (
    <div className="p-4 border-b border-purple-500/30">
      <div className="space-y-3">
        <h3 className="text-sm font-medium text-purple-300 mb-3">
          Режим работы арт-цеха
        </h3>
        
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "h-auto p-3 flex flex-col items-center space-y-2 transition-all",
              "border border-purple-500/30",
              currentMode === "concept" 
                ? "bg-purple-500/20 text-purple-300 border-purple-400 neon-glow" 
                : "hover:bg-purple-500/10 text-purple-400 hover:border-purple-400/50"
            )}
            onClick={() => switchMode("concept")}
            disabled={isLoading}
            data-testid="button-design-concept"
          >
            <Shirt className="w-5 h-5" />
            <span className="text-xs font-medium">Дизайн концепция</span>
          </Button>
          
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "h-auto p-3 flex flex-col items-center space-y-2 transition-all",
              "border border-purple-500/30",
              currentMode === "prints" 
                ? "bg-purple-500/20 text-purple-300 border-purple-400 neon-glow" 
                : "hover:bg-purple-500/10 text-purple-400 hover:border-purple-400/50"
            )}
            onClick={() => switchMode("prints")}
            disabled={isLoading}
            data-testid="button-design-prints"
          >
            <Palette className="w-5 h-5" />
            <span className="text-xs font-medium">Принты</span>
          </Button>
        </div>
        
        <div className="text-xs text-purple-400/70 text-center">
          {currentMode === "concept" 
            ? "Разработка эскизов одежды от идеи до лекал" 
            : "Создание принтов для нанесения на одежду"
          }
        </div>
      </div>
    </div>
  );
}