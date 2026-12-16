import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from './User';

/**
 * Token scope (audit finding M-4):
 * - 'full': general API access via Authorization: Bearer.
 * - 'feed': read-only, accepted ONLY by the iCal feed routes (?token=...).
 */
export type ApiTokenScope = 'full' | 'feed';

@Entity('api_tokens')
export class ApiToken {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'user_id' })
  userId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;

  @Column('varchar')
  name!: string;

  @Column('varchar', { name: 'token_prefix' })
  tokenPrefix!: string;

  @Column('varchar', { name: 'token_hash', unique: true })
  tokenHash!: string;

  @Column('varchar', { default: 'full' })
  scope!: ApiTokenScope;

  @Column('datetime', { name: 'last_used_at', nullable: true })
  lastUsedAt?: Date | null;

  @Column('datetime', { name: 'expires_at', nullable: true })
  expiresAt?: Date | null;

  @Column('datetime', { name: 'revoked_at', nullable: true })
  revokedAt?: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
