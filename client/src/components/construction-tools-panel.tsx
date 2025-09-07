import { useState } from "react";
import { Calculator, Ruler, DollarSign, Hammer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const clothingTypes = [
  { value: "tshirt", label: "Футболка" },
  { value: "hoodie", label: "Худи" },
  { value: "pants", label: "Брюки" },
  { value: "shorts", label: "Шорты" },
  { value: "jacket", label: "Куртка" },
  { value: "cargo", label: "Карго" }
];

const sizes = [
  { value: "XS", label: "XS" },
  { value: "S", label: "S" },
  { value: "M", label: "M" },
  { value: "L", label: "L" },
  { value: "XL", label: "XL" },
  { value: "XXL", label: "XXL" },
  { value: "XXXL", label: "XXXL" }
];

const fabricTypes = [
  { value: "jersey", label: "Кулирка пенье" },
  { value: "fleece", label: "Футер" },
  { value: "cotton", label: "Хлопок" },
  { value: "denim", label: "Деним" }
];

export default function ConstructionToolsPanel() {
  const [clothingType, setClothingType] = useState("tshirt");
  const [size, setSize] = useState("M");
  const [fabric, setFabric] = useState("jersey");
  const [quantity, setQuantity] = useState(1);
  const [result, setResult] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [currentTool, setCurrentTool] = useState<string>("");

  const calculateFabric = async () => {
    setLoading(true);
    setCurrentTool("fabric");
    try {
      const response = await fetch('/api/construction/fabric-consumption', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clothingType,
          size,
          fabricType: fabric,
          quantity: 1
        })
      });
      
      if (response.ok) {
        const data = await response.json();
        setResult(data);
      } else {
        alert('Ошибка при расчете ткани');
      }
    } catch (error) {
      console.error('Error:', error);
      alert('Ошибка при расчете ткани');
    }
    setLoading(false);
  };

  const generateSizes = async () => {
    setLoading(true);
    setCurrentTool("sizes");
    try {
      const response = await fetch(`/api/construction/size-chart/${clothingType}`);
      
      if (response.ok) {
        const data = await response.json();
        setResult(data);
      } else {
        alert('Ошибка при генерации размерной сетки');
      }
    } catch (error) {
      console.error('Error:', error);
      alert('Ошибка при генерации размерной сетки');
    }
    setLoading(false);
  };

  const calculateCost = async () => {
    setLoading(true);
    setCurrentTool("cost");
    try {
      const response = await fetch('/api/construction/cost-calculation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clothingType,
          size,
          fabricKey: fabric,
          quantity,
          customOptions: {}
        })
      });
      
      if (response.ok) {
        const data = await response.json();
        setResult(data);
      } else {
        alert('Ошибка при расчете себестоимости');
      }
    } catch (error) {
      console.error('Error:', error);
      alert('Ошибка при расчете себестоимости');
    }
    setLoading(false);
  };

  return (
    <Card className="holographic border-purple-500/30" data-testid="construction-tools-panel">
      <CardHeader className="pb-3">
        <CardTitle className="text-purple-100 flex items-center space-x-2">
          <Hammer className="h-5 w-5" />
          <span>Конструкторские инструменты</span>
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Параметры */}
        <div className="space-y-3">
          <div className="space-y-2">
            <Label className="text-xs text-purple-300">Тип одежды</Label>
            <Select value={clothingType} onValueChange={setClothingType}>
              <SelectTrigger className="h-8 text-xs bg-black/50 border-purple-500/30" data-testid="select-clothing-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {clothingTypes.map(type => (
                  <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-2">
              <Label className="text-xs text-purple-300">Размер</Label>
              <Select value={size} onValueChange={setSize}>
                <SelectTrigger className="h-8 text-xs bg-black/50 border-purple-500/30" data-testid="select-size">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sizes.map(s => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-xs text-purple-300">Ткань</Label>
              <Select value={fabric} onValueChange={setFabric}>
                <SelectTrigger className="h-8 text-xs bg-black/50 border-purple-500/30" data-testid="select-fabric">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {fabricTypes.map(f => (
                    <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs text-purple-300">Количество</Label>
            <Input
              type="number"
              min="1"
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
              className="h-8 text-xs bg-black/50 border-purple-500/30"
              data-testid="input-quantity"
            />
          </div>
        </div>

        {/* Кнопки инструментов */}
        <div className="space-y-2">
          <Button 
            onClick={calculateFabric}
            disabled={loading}
            className="w-full h-8 text-xs bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/30 text-purple-100"
            data-testid="button-calculate-fabric"
          >
            <Ruler className="h-3 w-3 mr-1" />
            {loading && currentTool === "fabric" ? "Расчет..." : "Расход ткани"}
          </Button>
          
          <Button 
            onClick={generateSizes}
            disabled={loading}
            className="w-full h-8 text-xs bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/30 text-purple-100"
            data-testid="button-generate-sizes"
          >
            <Calculator className="h-3 w-3 mr-1" />
            {loading && currentTool === "sizes" ? "Генерация..." : "Размерная сетка"}
          </Button>
          
          <Button 
            onClick={calculateCost}
            disabled={loading}
            className="w-full h-8 text-xs bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/30 text-purple-100"
            data-testid="button-calculate-cost"
          >
            <DollarSign className="h-3 w-3 mr-1" />
            {loading && currentTool === "cost" ? "Расчет..." : "Себестоимость"}
          </Button>
        </div>

        {/* Результаты */}
        {result && (
          <Card className="border-purple-500/20 bg-purple-500/5" data-testid="calculation-result">
            <CardContent className="p-3">
              {currentTool === "fabric" && (
                <div className="space-y-1">
                  <div className="text-xs font-medium text-purple-300">Расход ткани</div>
                  <div className="text-sm text-white">
                    Общий расход: <span className="font-bold">{result.totalConsumption}м</span>
                  </div>
                  {result.breakdown && (
                    <div className="text-xs text-purple-400 mt-2">
                      {result.breakdown.map((part: any, index: number) => (
                        <div key={index}>• {part.part}: {part.area}м²</div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {currentTool === "sizes" && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-purple-300">Размерная сетка</div>
                  <div className="space-y-1">
                    {Object.entries(result).map(([size, measurements]) => (
                      <div key={size} className="text-xs">
                        <span className="text-purple-300 font-medium">{size}:</span>
                        <span className="text-white ml-2">
                          {Object.entries(measurements as Record<string, number>)
                            .map(([key, value]) => `${key} ${value}см`)
                            .join(', ')}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {currentTool === "cost" && (
                <div className="space-y-1">
                  <div className="text-xs font-medium text-purple-300">Себестоимость</div>
                  <div className="text-sm text-white">
                    Итого: <span className="font-bold text-green-400">{result.totalPerItem}₽/шт</span>
                  </div>
                  {result.breakdown && result.breakdown.fabric && (
                    <div className="text-xs text-purple-400 space-y-1 mt-2">
                      <div>• Ткань: {result.breakdown.fabric.total}₽</div>
                      <div>• Фурнитура: {result.accessoryCost || 0}₽</div>
                      <div>• Работа: {result.serviceCost || 0}₽</div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </CardContent>
    </Card>
  );
}