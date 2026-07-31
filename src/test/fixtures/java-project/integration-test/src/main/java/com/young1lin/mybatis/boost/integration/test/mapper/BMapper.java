package com.young1lin.mybatis.boost.integration.test.mapper;

import com.young1lin.mybatis.boost.integration.test.domain.MpUser;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface BMapper extends AMapper<MpUser> {
}
