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

  @Column('simple-json')
  payload!: Record<string, unknown>;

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
