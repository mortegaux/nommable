import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Webhook } from './Webhook';

@Entity('webhook_deliveries')
export class WebhookDelivery {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'webhook_id' })
  webhookId!: string;

  @ManyToOne(() => Webhook, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'webhook_id' })
  webhook!: Webhook;

  @Column('varchar')
  event!: string;

  // NOTE (audit M-5): the full event payload used to be stored here. It is
  // no longer persisted — the delivery log only needs event/status metadata,
  // and retaining recipe/meal-plan data at rest exposed it in database
  // leaks and unencrypted backups. The outbound delivery still sends the
  // payload to the receiver; it is just not kept. See migration
  // 1799100000000-DropWebhookDeliveryPayload.

  @Column('varchar')
  status!: 'success' | 'failed';

  @Column('integer', { name: 'status_code', nullable: true })
  statusCode?: number | null;

  @Column('text', { nullable: true })
  error?: string | null;

  @Column('integer', { default: 1 })
  attempts!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
