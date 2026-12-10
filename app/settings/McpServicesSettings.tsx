import { SettingsDrawer } from "@/components/Chrome";

// 计划接入的 MCP 服务（与后端 /api/tools 一致），后期接入
const MCP_SERVERS = [
  { id: "amap", name: "高德地图", desc: "地点搜索、路线规划、周边、天气" },
  { id: "mcdonalds", name: "麦当劳", desc: "门店、菜单、优惠券、点餐" },
];

export default function McpServicesSettings() {
  return (
    <SettingsDrawer title="MCP 服务">
      <div className="divide-y divide-line">
        {MCP_SERVERS.map((m) => (
          <div key={m.id} className="flex items-center gap-3 px-4 py-3">
            <div className="flex-1">
              <p className="text-[16px]">{m.name}</p>
              <p className="text-[12px] text-mute">{m.desc}</p>
            </div>
            <span className="shrink-0 rounded-capsule bg-fog px-2.5 py-0.5 text-[12px] text-mute">后期接入</span>
          </div>
        ))}
      </div>
    </SettingsDrawer>
  );
}
