# Agent Note: Optional platform packages do not block third-party notices

Status: implemented

[English](2026-08-19-optional-platform-notice-resolution.md) | 中文

## Problem

第三方声明生成器会扫描 Claude Agent SDK 声明的全部平台 payload，但当当前主机没有安装某个平台时，pnpm 可能只留下空的 virtual store 目录。此时前缀匹配会直接触发 `ENOENT`，而不是让生成器跳过这个不可用 payload。

## Decision

`virtualManifest()` 在读取前检查前缀匹配到的 manifest 是否存在；不存在时继续执行内容扫描。因此，声明生成器会校验所有已安装 payload，同时容忍缺失的平台 payload；如果一个 payload 都没有安装，或已安装 manifest 与 SDK 声明不一致，门禁仍会失败。

回归测试覆盖了空前缀目录后跟随有效内容扫描匹配的情况。已提交的 `THIRD_PARTY_NOTICES.md` 仍由 workspace manifest 生成，本次兼容性修复不会改变其内容。

## Alternatives considered

**在每台主机安装所有平台包：** 这会增加安装成本，并且仍然依赖 registry 可用性，也不符合 pnpm 对可选平台依赖的行为。

**从声明文件中移除平台 payload：** 这会隐藏 SDK 声明的包，削弱已发布产物的披露完整性。

**改为从 lockfile 读取信息：** lockfile 能标识版本，但不提供本门禁需要校验的已安装包元数据和 license 字段。

## Consequences

跨平台 clean checkout 只要安装了当前主机可用的 optional payload，就可以运行第三方声明门禁。门禁仍要求至少有一个 payload 已安装，并对每个找到的 payload 保留严格的版本、包身份和 license 校验。
