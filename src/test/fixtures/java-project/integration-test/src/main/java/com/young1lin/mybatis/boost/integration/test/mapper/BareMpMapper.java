package com.young1lin.mybatis.boost.integration.test.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.young1lin.mybatis.boost.integration.test.domain.Role;

/**
 * No @Mapper annotation and no org.apache.ibatis import — exercises the
 * detection gap (the extension currently does not recognize baomidou imports).
 */
public interface BareMpMapper extends BaseMapper<Role> {
}
