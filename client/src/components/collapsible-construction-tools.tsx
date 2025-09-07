import { useState } from "react";
import { ChevronDown, ChevronUp, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import ConstructionToolsPanel from "./construction-tools-panel";
import { cn } from "@/lib/utils";

export function CollapsibleConstructionTools() {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "w-full justify-between h-auto p-3 transition-all",
            "border border-purple-500/30 hover:bg-purple-500/10 hover:border-purple-400/50",
            isOpen && "bg-purple-500/20 border-purple-400 neon-glow"
          )}
          data-testid="button-toggle-construction-tools"
        >
          <div className="flex items-center space-x-2">
            <Wrench className="w-4 h-4 text-purple-400" />
            <span className="text-sm font-medium text-purple-300">
              Конструкторские инструменты
            </span>
          </div>
          {isOpen ? (
            <ChevronUp className="w-4 h-4 text-purple-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-purple-400" />
          )}
        </Button>
      </CollapsibleTrigger>
      
      <CollapsibleContent className="space-y-0">
        <div className="pt-3">
          <ConstructionToolsPanel />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}