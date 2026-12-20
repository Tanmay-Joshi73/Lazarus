import { Plug } from "lucide-react";
import { Card, EmptyState, PageHeader } from "../components/ui";

export const IntegrationsPage = () => {
  return (
    <div>
      <PageHeader
        title="Integrations"
        subtitle="Connect alerting channels such as Slack, Discord, Email, and Webhooks"
      />
      <Card>
        <EmptyState
          icon={Plug}
          title="No integrations configured"
          description="Alerting integrations will appear here once connected."
        />
      </Card>
    </div>
  );
};

